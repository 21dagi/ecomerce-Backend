import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  deliveryPricing,
  orders,
  places,
  products,
} from '../../src/database/schema/index.js';
import {
  straightMeters,
  type LatLng,
} from '../../src/modules/locations/geo.js';
import { createTestApp, type TestAppContext } from './create-test-app.js';
import { addPlace, extractCookies, seedAccessControl } from './factories.js';

const ORIGIN = 'http://localhost:3001';
/** 5 km north of Dembel. */
const HOME = { lat: 9.05037, lng: 38.7672 };

const roads = {
  down: false,
  calls: 0,
  distances: async (from: LatLng, to: readonly LatLng[]) => {
    if (roads.down) throw new Error('fetch failed');
    roads.calls += 1;
    return to.map((place) => Math.round(straightMeters(from, place) * 1.2));
  },
  isNearRoad: async () => true,
};

describe('Profile, saved places and current location (e2e)', () => {
  let ctx: TestAppContext;
  let productId: string;

  beforeAll(async () => {
    ctx = await createTestApp({ roads });
  });

  beforeEach(async () => {
    roads.down = false;
    roads.calls = 0;
    await ctx.resetState();
    await seedAccessControl(ctx.db);
    const [product] = await ctx.db
      .insert(products)
      .values({
        slug: 'mouse',
        sku: 'MOUSE',
        name: 'Mouse',
        status: 'active',
        priceEtb: '1000.00',
        stockQty: 50,
      })
      .returning();
    productId = product!.id;
  });

  afterAll(async () => {
    await ctx.close();
  });

  async function shopper() {
    const send = (
      method: 'post' | 'put' | 'patch' | 'delete',
      path: string,
      body: object = {},
      cookies = cookie,
    ) =>
      ctx.http[method](path)
        .set('Origin', ORIGIN)
        .set('Cookie', cookies)
        .send(body);
    let cookie = '';
    const registered = await send('post', '/auth/register', {
      fullName: 'Hana Tesfaye',
      email: `buyer.${randomUUID()}@gibe.et`,
      password: 'super-secure-password',
    }).expect(201);
    cookie = Object.values(extractCookies(registered.headers['set-cookie']))
      .map((item) => item.raw.split(';')[0])
      .join('; ');
    const get = (path: string) => ctx.http.get(path).set('Cookie', cookie);
    return {
      send,
      get,
      me: async () => (await get('/auth/me').expect(200)).body.customer,
      places: async () => (await get('/me/places').expect(200)).body,
      save: (body: object) =>
        send('post', '/me/places', {
          label: 'Home',
          address: 'Blue gate',
          ...body,
        }),
      order: (body: object) =>
        send('post', '/checkout', {
          name: 'Hana Tesfaye',
          phone: '0911234567',
          address: 'Blue gate',
          paymentTiming: 'pre',
          buyNow: { productId, quantity: 1 },
          ...body,
        }).set('Idempotency-Key', randomUUID()),
    };
  }

  it('changes the name and phone, and keeps a phone to one account', async () => {
    const [hana, abel] = [await shopper(), await shopper()];
    const saved = await hana
      .send('patch', '/auth/me', {
        fullName: ' Hana T. ',
        phone: '0911 23 45 67',
      })
      .expect(200);
    expect(saved.body.customer).toMatchObject({
      fullName: 'Hana T.',
      phone: '+251911234567',
    });
    const taken = await abel.send('patch', '/auth/me', {
      fullName: 'Abel',
      phone: '+251911234567',
    });
    expect(taken.status).toBe(409);
    expect(taken.body.error.code).toBe('PHONE_IN_USE');
    await abel
      .send('patch', '/auth/me', { fullName: 'Abel', phone: '12345' })
      .expect(400);
    await hana
      .send('patch', '/auth/me', { fullName: 'Hana T.', phone: '' })
      .expect(200);
    expect((await hana.me()).phone).toBeNull();
    await ctx.http
      .patch('/auth/me')
      .set('Origin', ORIGIN)
      .send({ fullName: 'Nobody', phone: '' })
      .expect(401);
  });

  it('fills an empty phone from the first order, and never changes it', async () => {
    const placeId = await addPlace(ctx.db);
    const [hana, abel] = [await shopper(), await shopper()];
    await hana.order({ placeId }).expect(201);
    expect((await hana.me()).phone).toBe('+251911234567');
    await hana.order({ placeId, phone: '0922000000' }).expect(201);
    expect((await hana.me()).phone).toBe('+251911234567');
    // Already the phone of another account, so the order only uses it.
    await abel.order({ placeId }).expect(201);
    expect((await abel.me()).phone).toBeNull();
  });

  it('prices the current location by road and names the nearest place', async () => {
    await addPlace(ctx.db, {
      name: 'Edna Mall',
      kind: 'shop',
      area: 'Bole',
      lat: 9.051,
      lng: 38.768,
    });
    await addPlace(ctx.db, { name: 'Secret', hidden: true, ...HOME });
    const hana = await shopper();
    const at = (body: object) => hana.send('post', '/delivery/places/at', body);
    const found = await at({ ...HOME, lat: HOME.lat + 0.000001 }).expect(200);
    expect(found.body.place).toMatchObject({
      ...HOME,
      id: null,
      name: 'Near Edna Mall',
      area: 'Bole',
      km: 6,
      estimated: false,
      feeEtb: '120.00',
    });
    await at(HOME).expect(200);
    expect(roads.calls).toBe(1);
    // Swapped, or abroad.
    await at({ lat: HOME.lng, lng: HOME.lat }).expect(400);
    const far = await at({ lat: 9.5, lng: 38.7672 }).expect(200);
    expect(far.body.place).toMatchObject({
      deliverable: false,
      name: 'Pinned location',
    });

    const placed = await hana
      .order({ point: HOME, expectedDeliveryFeeEtb: '120.00' })
      .expect(201);
    expect(placed.body.totalEtb).toBe('1120.00');
    const [row] = await ctx.db
      .select()
      .from(orders)
      .where(eq(orders.orderNumber, placed.body.orderNumber));
    expect(row).toMatchObject({
      placeId: null,
      placeName: 'Near Edna Mall',
      placeLat: HOME.lat,
      placeLng: HOME.lng,
      deliveryZoneName: 'Bole',
      deliveryKm: 6,
    });
    await hana.order({ point: { lat: 9.5, lng: 38.7672 } }).expect(409);
    await hana.order({ point: HOME, placeId: randomUUID() }).expect(400);
  });

  it('guesses while roads cannot be asked, and does not keep the guess', async () => {
    await addPlace(ctx.db);
    const hana = await shopper();
    const at = () => hana.send('post', '/delivery/places/at', HOME).expect(200);
    roads.down = true;
    expect((await at()).body.place).toMatchObject({ estimated: true });
    roads.down = false;
    expect((await at()).body.place).toMatchObject({ estimated: false, km: 6 });
  });

  it('says so when there is no starting point yet', async () => {
    const hana = await shopper();
    const refused = await hana.send('post', '/delivery/places/at', HOME);
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('DELIVERY_UNAVAILABLE');
  });

  it('saves, changes and removes places, with one default', async () => {
    const placeId = await addPlace(ctx.db, { name: 'Bole Atlas' });
    const hana = await shopper();
    const first = await hana.save({ placeId }).expect(201);
    expect(first.body.saved).toMatchObject([
      {
        label: 'Home',
        isDefault: true,
        recipientName: null,
        place: { id: placeId, name: 'Bole Atlas', deliverable: true },
      },
    ]);
    const second = await hana
      .save({
        label: 'Mother',
        point: HOME,
        recipientName: 'Almaz',
        phone: '0911000000',
        isDefault: true,
      })
      .expect(201);
    expect(
      second.body.saved.map((item: { label: string; isDefault: boolean }) => [
        item.label,
        item.isDefault,
      ]),
    ).toEqual([
      ['Mother', true],
      ['Home', false],
    ]);
    const [mother, home] = second.body.saved;
    expect(mother.phone).toBe('+251911000000');

    // Prices follow the store, and a removed place keeps its point.
    await ctx.db.update(deliveryPricing).set({ pricePerKmEtb: '50.00' });
    await ctx.db.delete(places).where(eq(places.id, placeId));
    const later = await hana.places();
    expect(later.saved[0].place.feeEtb).toBe('150.00');
    expect(later.saved[1].place).toMatchObject({ id: null, deliverable: true });

    // Nobody else can reach them.
    const abel = await shopper();
    await abel.send('delete', `/me/places/${home.id}`).expect(404);
    await abel
      .send('put', `/me/places/${home.id}`, {
        label: 'Mine',
        address: 'x',
        point: HOME,
      })
      .expect(404);

    const left = await hana
      .send('delete', `/me/places/${mother.id}`)
      .expect(200);
    expect(left.body.saved).toMatchObject([{ id: home.id, isDefault: true }]);
    await hana.save({}).expect(400);
    await hana.save({ point: HOME, address: ' ' }).expect(400);
  });

  it('stops at ten places, also when they are sent together', async () => {
    await addPlace(ctx.db);
    const hana = await shopper();
    const answers = await Promise.all(
      Array.from({ length: 12 }, (_, index) =>
        hana.save({ point: HOME, address: `Door ${index}` }),
      ),
    );
    expect(answers.filter((answer) => answer.status === 201)).toHaveLength(10);
    const { saved } = await hana.places();
    expect(saved).toHaveLength(10);
    expect(
      saved.filter((item: { isDefault: boolean }) => item.isDefault),
    ).toHaveLength(1);
  });

  it('remembers where orders went, without the saved ones', async () => {
    const [bole, piassa] = [
      await addPlace(ctx.db, { name: 'Bole Atlas' }),
      await addPlace(ctx.db, { name: 'Piassa' }),
    ];
    const hana = await shopper();
    await hana.order({ placeId: bole }).expect(201);
    await hana.order({ placeId: piassa, address: 'Taitu' }).expect(201);
    await hana.order({ placeId: bole, address: 'BLUE GATE' }).expect(201);
    const names = async () =>
      (await hana.places()).recent.map(
        (item: { place: { name: string }; address: string }) => [
          item.place.name,
          item.address,
        ],
      );
    expect(await names()).toEqual([
      ['Bole Atlas', 'BLUE GATE'],
      ['Piassa', 'Taitu'],
    ]);
    await hana.save({ placeId: bole }).expect(201);
    expect(await names()).toEqual([['Piassa', 'Taitu']]);
    expect((await (await shopper()).places()).recent).toEqual([]);
  });
});
