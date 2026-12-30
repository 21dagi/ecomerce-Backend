import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  deliveryPricing,
  deliveryZones,
  orders,
  places,
  products,
} from '../../src/database/schema/index.js';
import { createTestApp, type TestAppContext } from './create-test-app.js';
import {
  addPlace,
  createDriver,
  createStaffUser,
  extractCookies,
  firstCookiePair,
  seedAccessControl,
} from './factories.js';

const ORIGIN = 'http://localhost:3001';

describe('Checkout with delivery by distance (e2e)', () => {
  let ctx: TestAppContext;
  let productId: string;
  let buyer: string;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  beforeEach(async () => {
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
    buyer = await shopper();
  });

  afterAll(async () => {
    await ctx.close();
  });

  const send = (
    method: 'post' | 'put' | 'patch' | 'delete',
    path: string,
    cookie: string,
    body: object = {},
  ) =>
    ctx.http[method](path)
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send(body);

  async function shopper() {
    const registered = await send('post', '/auth/register', '', {
      fullName: 'Hana Tesfaye',
      email: `buyer.${randomUUID()}@gibe.et`,
      password: 'super-secure-password',
    }).expect(201);
    const cookie = Object.values(
      extractCookies(registered.headers['set-cookie']),
    )
      .map((item) => item.raw.split(';')[0])
      .join('; ');
    await fill(cookie);
    return cookie;
  }

  const fill = (cookie: string) =>
    send('post', '/cart/items', cookie, { productId, quantity: 1 }).expect(201);

  const place = (extras: object) =>
    send('post', '/checkout', buyer, {
      name: 'Hana Tesfaye',
      phone: '0911234567',
      address: 'Sunshine building, 3rd floor',
      paymentTiming: 'pre',
      ...extras,
    }).set('Idempotency-Key', randomUUID());

  async function admin() {
    const login = { email: 'admin@gibe.et', password: 'admin-password-1234' };
    await createStaffUser(ctx.db, ctx.env, login);
    const res = await send('post', '/admin/auth/login', '', login).expect(200);
    return firstCookiePair(res.headers['set-cookie']);
  }

  const orderRow = async (orderNumber: string) => {
    const [row] = await ctx.db
      .select()
      .from(orders)
      .where(eq(orders.orderNumber, orderNumber));
    return row!;
  };

  it('works out the fee itself and keeps the place and price on the order', async () => {
    const placeId = await addPlace(ctx.db, {
      name: 'Friendship Mall',
      kind: 'shop',
      area: 'Bole',
      lat: 8.9893,
      lng: 38.7887,
      meters: 6_640,
    });
    const placed = await place({
      placeId,
      expectedDeliveryFeeEtb: '145.00',
      // Anything else about the price is ignored.
      deliveryFeeEtb: '1.00',
    }).expect(201);
    expect(placed.body.totalEtb).toBe('1145.00');

    const saved = {
      zoneId: null,
      placeId,
      placeName: 'Friendship Mall',
      deliveryZoneName: 'Bole',
      deliveryAddress: 'Sunshine building, 3rd floor',
      deliveryKm: 6.6,
      deliveryKmEstimated: false,
      pricePerKmEtb: '40.00',
      deliveryFeeEtb: '145.00',
      fulfillmentType: 'Delivery',
    };
    expect(await orderRow(placed.body.orderNumber)).toMatchObject(saved);

    // Neither new prices nor losing the place touch an order that was placed.
    await ctx.db.update(deliveryPricing).set({ pricePerKmEtb: '90.00' });
    await ctx.db.delete(places);
    expect(await orderRow(placed.body.orderNumber)).toMatchObject({
      ...saved,
      placeId: null,
    });
    const seen = await ctx.http
      .get(`/me/orders/${placed.body.orderNumber}`)
      .set('Cookie', buyer)
      .expect(200);
    expect(seen.body.place).toEqual({
      name: 'Friendship Mall',
      lat: 8.9893,
      lng: 38.7887,
      km: 6.6,
      estimated: false,
      pricePerKmEtb: 40,
    });
  });

  it('shows a changed fee before it places the order', async () => {
    const placeId = await addPlace(ctx.db);
    await ctx.http.get('/delivery/places?q=bole').expect(200);
    await ctx.db.update(deliveryPricing).set({ pricePerKmEtb: '50.00' });
    const refused = await place({ placeId, expectedDeliveryFeeEtb: '250' });
    expect(refused.status).toBe(409);
    expect(refused.body.error).toMatchObject({
      code: 'DELIVERY_FEE_CHANGED',
      details: { delivery: { id: placeId, feeEtb: '310.00', km: 9.2 } },
    });
    expect(await ctx.db.select().from(orders)).toHaveLength(0);
    const again = await place({ placeId, expectedDeliveryFeeEtb: '310.00' });
    expect(again.body.totalEtb).toBe('1310.00');
  });

  it('refuses a place that is too far, hidden or unknown', async () => {
    const adama = await addPlace(ctx.db, {
      name: 'Adama',
      kind: 'town',
      meters: 90_400,
    });
    const hidden = await addPlace(ctx.db, { name: 'Old shop', hidden: true });
    const far = await place({ placeId: adama });
    expect(far.status).toBe(409);
    expect(far.body.error).toMatchObject({
      code: 'DELIVERY_UNAVAILABLE',
      message: 'Adama is too far for delivery.',
    });
    for (const placeId of [hidden, randomUUID()]) {
      const refused = await place({ placeId });
      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe('DELIVERY_UNAVAILABLE');
    }
    expect(await ctx.db.select().from(orders)).toHaveLength(0);
  });

  it('no longer sells delivery at the old price of an area', async () => {
    const [area] = await ctx.db
      .insert(deliveryZones)
      .values({ name: 'Arada', region: 'Addis Ababa', feeEtb: '150.00' })
      .returning();
    const refused = await place({ zoneId: area!.id });
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('DELIVERY_UNAVAILABLE');
  });

  it('needs one destination, and an address for a delivery', async () => {
    const placeId = await addPlace(ctx.db);
    await place({}).expect(400);
    await place({ placeId, zoneId: randomUUID() }).expect(400);
    await place({ placeId, address: '  ' }).expect(400);
    await place({ placeId, expectedDeliveryFeeEtb: '-5' }).expect(400);
  });

  it('offers pay on delivery only within its distance', async () => {
    const near = await addPlace(ctx.db, { name: 'Near', meters: 15_000 });
    const far = await addPlace(ctx.db, { name: 'Far', meters: 15_100 });
    await place({ placeId: far, paymentTiming: 'post' }).expect(400);
    await place({ placeId: near, paymentTiming: 'post' }).expect(201);
  });

  it('collects for free, at points that staff manage', async () => {
    const cookie = await admin();
    const [area] = await ctx.db
      .insert(deliveryZones)
      .values({ name: 'Arada', region: 'Addis Ababa', feeEtb: '150.00' })
      .returning();
    const created = await send('post', '/admin/zones', cookie, {
      name: 'Dembel desk',
      codAllowed: true,
      // Neither can be chosen any more.
      feeEtb: 500,
      isPickup: false,
    }).expect(201);
    const { id } = created.body.zone;
    const listed = await ctx.http.get('/admin/zones').set('Cookie', cookie);
    expect(listed.body.items.map((item: { id: string }) => item.id)).toEqual([
      id,
    ]);
    await send('patch', `/admin/zones/${area!.id}`, cookie, {
      name: 'X',
    }).expect(404);

    const placed = await place({ zoneId: id, address: undefined }).expect(201);
    expect(placed.body.totalEtb).toBe('1000.00');
    expect(await orderRow(placed.body.orderNumber)).toMatchObject({
      zoneId: id,
      placeName: null,
      deliveryAddress: 'Dembel desk',
      fulfillmentType: 'In-store pickup',
    });
    // Used by an order, so it is closed instead of deleted.
    await send('delete', `/admin/zones/${id}`, cookie).expect(204);
    await fill(buyer);
    expect((await place({ zoneId: id })).status).toBe(409);
  });

  it('gives the driver the distance first, and the exact point after accepting', async () => {
    const cookie = await admin();
    const numbers: string[] = [];
    for (const [name, meters] of [
      ['Friendship Mall', 6_600],
      ['Edna Mall', 7_200],
    ] as const) {
      const placeId = await addPlace(ctx.db, {
        name,
        meters,
        kind: 'shop',
        area: 'Bole',
        lat: 8.99,
        lng: 38.78,
      });
      const placed = await place({ placeId, paymentTiming: 'post' }).expect(
        201,
      );
      numbers.push(placed.body.orderNumber);
      await fill(buyer);
    }
    for (const number of numbers) {
      await send('post', `/admin/orders/${number}/confirm`, cookie).expect(201);
    }
    await send('post', '/admin/orders/pack', cookie, {
      orderNumbers: numbers,
    }).expect(201);
    const driverId = await createDriver(ctx.db);
    const day = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const request = await send('post', '/admin/delivery-requests', cookie, {
      orderNumbers: numbers,
      driverId,
      deliveryDate: day,
    }).expect(201);
    const code = String(request.body.link).split('/').pop()!;

    const waiting = await ctx.http.get(`/driver-requests/${code}`).expect(200);
    expect(waiting.body.areas).toEqual([{ name: 'Bole', orders: 2, km: 7.2 }]);
    expect(JSON.stringify(waiting.body)).not.toContain('Mall');

    const accepted = await send(
      'post',
      `/driver-requests/${code}/accept`,
      '',
    ).expect(200);
    expect(
      accepted.body.orders.map((order: { place: object }) => order.place),
    ).toEqual(
      expect.arrayContaining([
        { name: 'Friendship Mall', lat: 8.99, lng: 38.78, km: 6.6 },
        { name: 'Edna Mall', lat: 8.99, lng: 38.78, km: 7.2 },
      ]),
    );
  });
});
