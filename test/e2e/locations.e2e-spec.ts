import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  auditLogs,
  deliveryOrigins,
  outboxEvents,
  placeDistances,
  places,
  placeSearchMisses,
} from '../../src/database/schema/index.js';
import { DistanceCalculatorService } from '../../src/modules/locations/distance-calculator.service.js';
import {
  type LatLng,
  straightMeters,
} from '../../src/modules/locations/geo.js';
import { MissedSearchesService } from '../../src/modules/locations/missed-searches.service.js';
import {
  loadPlaces,
  type PlaceFileRow,
} from '../../src/modules/locations/place-file.js';
import { placeSearchText } from '../../src/modules/locations/place-text.js';
import { createTestApp, type TestAppContext } from './create-test-app.js';
import {
  createStaffUser,
  firstCookiePair,
  seedAccessControl,
} from './factories.js';

const ORIGIN = 'http://localhost:3001';
const DEMBEL = { lat: 9.0054, lng: 38.7672 };

/** Roads are 20% longer than the line, and end south of Ziway. */
const roads = {
  down: false,
  calls: 0,
  distances: async (from: LatLng, to: readonly LatLng[]) => {
    if (roads.down) throw new Error('fetch failed');
    roads.calls += 1;
    return to.map((place) =>
      place.lat < 7.9 ? null : Math.round(straightMeters(from, place) * 1.2),
    );
  },
  isNearRoad: async (place: LatLng) => {
    if (roads.down) throw new Error('fetch failed');
    return place.lat >= 7.9;
  },
};

const row = (
  key: string,
  name: string,
  /** Kilometres north of Dembel. */
  north: number,
  extra: Partial<PlaceFileRow> = {},
): PlaceFileRow => {
  const place = {
    key,
    name,
    name_am: null,
    aliases: [],
    kind: 'area',
    area: null,
    lat: DEMBEL.lat + north / 111.195,
    lng: DEMBEL.lng,
    importance: 50,
    ...extra,
  };
  return {
    ...place,
    search_text: placeSearchText([
      place.name,
      place.name_am ?? '',
      ...place.aliases,
    ]),
  };
};

const FILE = [
  row('n1', 'Mexico', 2),
  row('n2', 'Sidist Kilo', 5, { name_am: 'ስድስት ኪሎ' }),
  row('n3', 'Megenagna', 4, { importance: 90 }),
  row('n4', 'Megenagna Bank', 3, { kind: 'office', importance: 10 }),
  row('n5', 'Megenagna', 30),
  row('n6', 'Hawassa', -210, { kind: 'town' }),
  row('n7', 'አራት ኪሎ', 4.5),
];

describe('Places and delivery prices (e2e)', () => {
  let ctx: TestAppContext;
  let admin: string;

  beforeAll(async () => {
    ctx = await createTestApp({ roads });
  });

  beforeEach(async () => {
    roads.down = false;
    roads.calls = 0;
    await ctx.resetState();
    await seedAccessControl(ctx.db);
    await loadPlaces(ctx.db, FILE);
    await calculate();
    admin = await staff('SUPER_ADMIN');
  });

  afterAll(async () => {
    await ctx.close();
  });

  const calculate = () => ctx.app.get(DistanceCalculatorService).run();
  const get = (path: string, cookie = admin) =>
    ctx.http.get(path).set('Cookie', cookie);
  const send = (
    method: 'post' | 'put' | 'patch' | 'delete',
    path: string,
    body: object = {},
    cookie = admin,
  ) =>
    ctx.http[method](path)
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send(body);
  const search = async (q: string, page = 1) =>
    (
      await ctx.http
        .get(`/delivery/places?q=${encodeURIComponent(q)}&page=${page}`)
        .expect(200)
    ).body as { items: Record<string, unknown>[]; hasMore: boolean };
  const names = async (q: string) =>
    (await search(q)).items.map((place) => place.name);
  const idOf = async (key: string) => {
    const [place] = await ctx.db
      .select({ id: places.id })
      .from(places)
      .where(eq(places.sourceKey, key));
    return place!.id;
  };

  async function staff(role: 'SUPER_ADMIN' | 'CATALOG'): Promise<string> {
    const email = `${role.toLowerCase()}@gibe.et`;
    const password = 'staff-password-1234';
    await createStaffUser(ctx.db, ctx.env, { email, password, role });
    const res = await ctx.http
      .post('/admin/auth/login')
      .set('Origin', ORIGIN)
      .send({ email, password })
      .expect(200);
    return firstCookiePair(res.headers['set-cookie']);
  }

  it('finds places however they are written, with the fee for each', async () => {
    const { items } = await search('6 kilo');
    // 5 km in a line, 6.0 by road, 3 of them free.
    expect(items[0]).toEqual({
      id: await idOf('n2'),
      name: 'Sidist Kilo',
      nameAm: 'ስድስት ኪሎ',
      kind: 'area',
      area: '',
      km: 6,
      estimated: false,
      deliverable: true,
      feeEtb: '120.00',
      codAllowed: true,
      estimatedDays: 0,
    });
    // With few answers, names that look alike follow the right one.
    expect(items.map((place) => place.name)).toEqual(['Sidist Kilo', 'አራት ኪሎ']);
    expect((await names('6kilo'))[0]).toBe('Sidist Kilo');
    expect(await names('ስድስት')).toEqual(['Sidist Kilo']);
    expect(await names('arat kilo')).toContain('አራት ኪሎ');
    // Exact and close first, then farther, then a bank with that name.
    expect(
      (await search('megenagna')).items.map((place) => [place.name, place.km]),
    ).toEqual([
      ['Megenagna', 4.8],
      ['Megenagna', 36],
      ['Megenagna Bank', 3.6],
    ]);
    expect(await names('magenagna')).toContain('Megenagna');
    expect(await names('mexiko')).toEqual(['Mexico']);
  });

  it('says what is too far, and estimates where no road is known', async () => {
    const [near, far] = (await search('megenagna')).items;
    expect(near).toMatchObject({ deliverable: true, codAllowed: true });
    expect(far).toMatchObject({ deliverable: false, codAllowed: false });
    const [hawassa] = (await search('hawassa')).items;
    expect(hawassa).toMatchObject({
      km: 273,
      estimated: true,
      deliverable: false,
    });
  });

  it('answers empty, short and strange searches with nothing', async () => {
    for (const q of ['', 'a', '%', '_', "'; drop table places; --", '((']) {
      expect(await search(q)).toEqual({ items: [], hasMore: false });
    }
    await ctx.http.get(`/delivery/places?q=${'x'.repeat(81)}`).expect(400);
    await ctx.http.get('/delivery/places?q=bole&page=21').expect(400);
  });

  it('gives ten at a time', async () => {
    await loadPlaces(
      ctx.db,
      Array.from({ length: 23 }, (_, index) =>
        row(`x${index}`, `Summit ${index}`, 1 + index / 10),
      ),
    );
    await calculate();
    const pages = [
      await search('summit'),
      await search('summit', 2),
      await search('summit', 3),
    ];
    expect(pages.map((page) => page.items.length)).toEqual([10, 10, 3]);
    expect(pages.map((page) => page.hasMore)).toEqual([true, true, false]);
    expect(
      new Set(pages.flatMap((page) => page.items.map((item) => item.id))).size,
    ).toBe(23);
  });

  it('shows staff the prices, tries new ones, and uses them once saved', async () => {
    const { pricing, origin, examples } = (
      await get('/admin/delivery/pricing').expect(200)
    ).body;
    expect(pricing).toEqual({
      pricePerKmEtb: '40.00',
      freeKm: 3,
      startingFeeEtb: '0.00',
      minimumFeeEtb: '0.00',
      roundToEtb: 5,
      maxKm: 30,
      codMaxKm: 15,
      sameDayMaxKm: 10,
      laterDays: 1,
      straightMarginPercent: 30,
    });
    expect(origin).toEqual({
      active: { name: 'Bole Dembel', ...DEMBEL },
      next: null,
    });
    expect(examples.map((place: { name: string }) => place.name)).toEqual([
      'Mexico',
      'Megenagna',
      'Megenagna',
    ]);

    const next = {
      ...pricing,
      pricePerKmEtb: 50,
      startingFeeEtb: 30,
      minimumFeeEtb: 100,
      sameDayMaxKm: 5,
      laterDays: 2,
    };
    const placeIds = [await idOf('n1'), await idOf('n2')];
    const tried = await send('post', '/admin/delivery/pricing/preview', {
      pricing: next,
      placeIds,
    }).expect(200);
    expect(tried.body.items).toMatchObject([
      { name: 'Mexico', feeEtb: '100.00', estimatedDays: 0 },
      { name: 'Sidist Kilo', feeEtb: '180.00', estimatedDays: 2 },
    ]);
    // Trying changes nothing for customers. Saving does, at once.
    expect((await search('mexico')).items[0]!.feeEtb).toBe('0.00');
    await send('put', '/admin/delivery/pricing', next).expect(200);
    expect((await search('mexico')).items[0]!.feeEtb).toBe('100.00');

    for (const wrong of [
      { pricePerKmEtb: -1 },
      { roundToEtb: 0 },
      { maxKm: 101 },
      { maxKm: 0 },
      { laterDays: 0 },
      { freeKm: 'x' },
    ]) {
      await send('put', '/admin/delivery/pricing', {
        ...next,
        ...wrong,
      }).expect(400);
    }
    const catalog = await staff('CATALOG');
    await get('/admin/delivery/pricing', catalog).expect(403);
    await get('/admin/places', catalog).expect(403);
    await send('put', '/admin/delivery/pricing', next, catalog).expect(403);
  });

  it('keeps the old distances until a new starting point is ready', async () => {
    const megenagna = { name: 'Megenagna', lat: FILE[2]!.lat, lng: DEMBEL.lng };
    const changed = await send(
      'put',
      '/admin/delivery/origin',
      megenagna,
    ).expect(200);
    expect(changed.body.origin).toMatchObject({
      active: { name: 'Bole Dembel' },
      next: { name: 'Megenagna', measured: 0, total: FILE.length, error: null },
    });
    const [event] = await ctx.db.select().from(outboxEvents);
    expect(event!.topic).toBe('delivery-origin.changed');
    expect((await search('megenagna')).items[0]!.km).toBe(4.8);

    // The calculator is down: nothing changes, and staff can see why.
    roads.down = true;
    await calculate();
    const waiting = (await get('/admin/delivery/pricing')).body.origin;
    expect(waiting.next.error).toBe('fetch failed');
    expect((await search('megenagna')).items[0]!.km).toBe(4.8);

    roads.down = false;
    await calculate();
    expect((await get('/admin/delivery/pricing')).body.origin).toEqual({
      active: megenagna,
      next: null,
    });
    expect((await search('megenagna')).items[0]!.km).toBe(0);
    expect(await ctx.db.select().from(placeDistances)).toHaveLength(
      FILE.length,
    );

    // A new name for the same point needs no calculation.
    const renamed = { ...megenagna, name: 'Megenagna store' };
    const answer = await send('put', '/admin/delivery/origin', renamed);
    expect(answer.body.origin).toEqual({ active: renamed, next: null });
  });

  it('refuses a starting point without roads, or that it cannot check', async () => {
    const hawassa = { name: 'Hawassa', lat: 7.05, lng: 38.47 };
    await send('put', '/admin/delivery/origin', hawassa).expect(400);
    await send('put', '/admin/delivery/origin', {
      name: 'Swapped',
      lat: 38.7,
      lng: 9,
    }).expect(400);
    roads.down = true;
    const down = { name: 'Bole', lat: 8.99, lng: 38.78 };
    await send('put', '/admin/delivery/origin', down).expect(503);
    expect(await ctx.db.select().from(deliveryOrigins)).toHaveLength(1);
  });

  it('replaces a starting point that is still being prepared', async () => {
    const change = (name: string, lat: number) =>
      send('put', '/admin/delivery/origin', { name, lat, lng: 38.76 });
    await Promise.all([change('First', 9.01), change('Second', 9.02)]);
    await change('Third', 9.03).expect(200);
    await calculate();
    expect(await ctx.db.select().from(deliveryOrigins)).toMatchObject([
      { name: 'Third', status: 'active' },
    ]);
  });

  it('lets staff add, correct, hide and remove places', async () => {
    const added = await send('post', '/admin/places', {
      name: 'Gibe warehouse',
      aliases: ['Gibe store'],
      kind: 'building',
      lat: DEMBEL.lat + 10 / 111.195,
      lng: DEMBEL.lng,
    }).expect(201);
    expect(added.body.place).toMatchObject({
      name: 'Gibe warehouse',
      meters: 12_000,
      byRoad: true,
      fromMap: false,
    });
    expect((await search('gibe store')).items).toMatchObject([{ km: 12 }]);

    const id = added.body.place.id as string;
    await send('patch', `/admin/places/${id}`, { lat: 9.1 }).expect(400);
    const moved = await send('patch', `/admin/places/${id}`, {
      lat: DEMBEL.lat + 5 / 111.195,
      lng: DEMBEL.lng,
    }).expect(200);
    expect(moved.body.place.meters).toBe(6_000);
    expect((await search('gibe store')).items).toMatchObject([{ km: 6 }]);

    // Without the calculator a place is saved, and offered once measured.
    roads.down = true;
    const later = await send('post', '/admin/places', {
      name: 'Later place',
      kind: 'other',
      lat: 9.02,
      lng: 38.77,
    }).expect(201);
    expect(later.body.place).toMatchObject({ meters: null, byRoad: null });
    expect(await names('later place')).toEqual([]);
    roads.down = false;
    await calculate();
    expect(await names('later place')).toEqual(['Later place']);

    const mexico = await idOf('n1');
    await send('delete', `/admin/places/${mexico}`).expect(409);
    await send('patch', `/admin/places/${mexico}`, { hidden: true }).expect(
      200,
    );
    expect(await names('mexico')).toEqual([]);
    const hidden = await get('/admin/places?state=hidden').expect(200);
    expect(hidden.body).toMatchObject({
      total: 1,
      items: [{ name: 'Mexico', hidden: true }],
    });
    expect((await get('/admin/places?q=gibe')).body.total).toBe(1);
    expect((await get('/admin/places?kind=town')).body.total).toBe(1);

    await send('delete', `/admin/places/${id}`).expect(204);
    await send('delete', `/admin/places/${id}`).expect(404);
    expect(await names('gibe store')).toEqual([]);
    const logs = await ctx.db.select().from(auditLogs);
    expect(logs.map((log) => log.action).sort()).toEqual([
      'place.create',
      'place.create',
      'place.delete',
      'place.update',
      'place.update',
    ]);
  });

  it('loads a newer map without losing the work of staff', async () => {
    const kilo = await idOf('n2');
    await send('patch', `/admin/places/${kilo}`, {
      aliases: ['University'],
    }).expect(200);
    const calls = roads.calls;
    const result = await loadPlaces(ctx.db, [
      row('n1', 'Mexico Square', 2),
      row('n3', 'Megenagna', 6),
      row('n9', 'New place', 1),
    ]);
    // n4 to n7 are gone. n2 was changed by staff, so it stays.
    expect(result).toEqual({ loaded: 3, removed: 4, originAdded: false });
    await calculate();
    expect(roads.calls).toBe(calls + 1);
    expect((await search('megenagna')).items).toMatchObject([{ km: 7.2 }]);
    expect(await names('mexico')).toEqual(['Mexico Square']);
    expect(await names('university')).toEqual(['Sidist Kilo']);
    expect(await names('new place')).toEqual(['New place']);
  });

  it('collects what was not found, and teaches a place that name', async () => {
    const miss = (q: string) =>
      ctx.http
        .post('/delivery/places/not-found')
        .set('Origin', ORIGIN)
        .send({ q });
    await miss('Shiromeda').expect(204);
    await miss('shiro-meda ').expect(204);
    await miss('Shiromeda').expect(204);
    // Known places, phone numbers and single letters are not kept.
    await miss('Megenagna').expect(204);
    await miss('0911223344').expect(204);
    await miss('xy').expect(204);

    const list = await get('/admin/places/not-found').expect(200);
    expect(list.body).toMatchObject({
      total: 2,
      items: [
        { query: 'Shiromeda', times: 2 },
        { query: 'shiro-meda', times: 1 },
      ],
    });
    const [first, second] = list.body.items as { id: string }[];
    await send('post', `/admin/places/not-found/${first!.id}/link`, {
      placeId: randomUUID(),
    }).expect(404);
    await send('post', `/admin/places/not-found/${first!.id}/link`, {
      placeId: await idOf('n2'),
    }).expect(200);
    expect(await names('shiromeda')).toEqual(['Sidist Kilo']);
    await send('delete', `/admin/places/not-found/${second!.id}`).expect(204);
    expect((await get('/admin/places/not-found')).body.total).toBe(0);

    await miss('Unknown village').expect(204);
    const misses = ctx.app.get(MissedSearchesService);
    await misses.clean();
    expect(await ctx.db.select().from(placeSearchMisses)).toHaveLength(1);
    await misses.clean(new Date(Date.now() + 91 * 86_400_000));
    expect(await ctx.db.select().from(placeSearchMisses)).toHaveLength(0);
  });
});
