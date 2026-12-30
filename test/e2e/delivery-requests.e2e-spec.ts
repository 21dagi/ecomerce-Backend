import { randomUUID } from 'node:crypto';
import type { Queue } from 'bullmq';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addisToday } from '../../src/common/time/addis-today.js';
import {
  deliveryRequestOrders,
  deliveryRequests,
  deliveryZones,
  drivers,
  mediaFiles,
  orderEvents,
  orderItems,
  orders,
  products,
  shipments,
  smsMessages,
} from '../../src/database/schema/index.js';
import { seedVehicles } from '../../src/database/seed/vehicles.seed.js';
import {
  addDays,
  isoWeekday,
} from '../../src/modules/delivery-requests/request-dates.js';
import { RequestCleanupService } from '../../src/modules/delivery-requests/request-cleanup.service.js';
import { RequestExpiryService } from '../../src/modules/delivery-requests/request-expiry.service.js';
import { MediaService } from '../../src/modules/media/media.service.js';
import { NotificationsService } from '../../src/modules/notifications/notifications.service.js';
import { OutboxDrainService } from '../../src/modules/notifications/outbox.drain.service.js';
import {
  type SmsProvider,
  SmsRejectedError,
} from '../../src/modules/notifications/sms/sms-provider.js';
import { SmsService } from '../../src/modules/notifications/sms.service.js';
import { OrdersReadService } from '../../src/modules/orders/orders-read.service.js';
import { REPORT_TABLES } from '../../src/modules/reports/report-tables.js';
import { createTestApp, type TestAppContext } from './create-test-app.js';
import {
  createStaffUser,
  firstCookiePair,
  seedAccessControl,
} from './factories.js';

const ORIGIN = 'http://localhost:3001';
const EVERY_DAY = [1, 2, 3, 4, 5, 6, 7];

interface Job {
  name: string;
  data: Record<string, unknown>;
}

describe('Delivery requests (e2e)', () => {
  let ctx: TestAppContext;
  let admin: string;
  let zoneId: string;
  let productId: string;
  let motorcycle: string;
  let serial = 0;
  const today = addisToday();

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  beforeEach(async () => {
    await ctx.resetState();
    await seedAccessControl(ctx.db);
    await ctx.db.transaction((tx) => seedVehicles(tx));
    admin = await staff('SUPER_ADMIN');
    const [zone] = await ctx.db
      .insert(deliveryZones)
      .values({ name: 'Bole', region: 'Addis Ababa', feeEtb: '100.00' })
      .returning();
    zoneId = zone!.id;
    const [product] = await ctx.db
      .insert(products)
      .values({
        name: 'Latitude 5440',
        slug: 'latitude',
        sku: 'LAT',
        status: 'active',
        priceEtb: '1000.00',
        stockQty: 50,
      })
      .returning();
    productId = product!.id;
    const options = await get('/admin/drivers/vehicle-options').expect(200);
    motorcycle = options.body.types.find(
      (type: { code: string }) => type.code === 'motorcycle',
    ).id;
  });

  afterAll(async () => {
    await ctx.close();
  });

  const get = (path: string, cookie = admin) =>
    ctx.http.get(path).set('Cookie', cookie);
  const post = (path: string, body: object = {}, cookie = admin) =>
    ctx.http.post(path).set('Origin', ORIGIN).set('Cookie', cookie).send(body);
  const patch = (path: string, body: object) =>
    ctx.http.patch(path).set('Origin', ORIGIN).set('Cookie', admin).send(body);
  /** The driver has no cookie, only the link. */
  const link = (code: string) => ctx.http.get(`/driver-requests/${code}`);
  const answer = (code: string, action: string, body: object = {}) =>
    ctx.http
      .post(`/driver-requests/${code}/${action}`)
      .set('Origin', ORIGIN)
      .send(body);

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

  async function addDriver(name: string, extra: object = {}): Promise<string> {
    serial += 1;
    const res = await post('/admin/drivers', {
      name,
      phone: `0911${String(serial).padStart(6, '0')}`,
      availableDays: EVERY_DAY,
      vehicle: { typeId: motorcycle, plate: `3-A${serial}` },
      ...extra,
    }).expect(201);
    return res.body.driver.id;
  }

  /** A packed pay on delivery order. */
  async function addOrder(
    over: Partial<typeof orders.$inferInsert> = {},
  ): Promise<string> {
    serial += 1;
    const orderNumber = `GIBE-2026-${1000 + serial}`;
    const [order] = await ctx.db
      .insert(orders)
      .values({
        orderNumber,
        customerName: 'Hana Tesfaye',
        phone: '+251911234567',
        zoneId,
        deliveryZoneName: 'Bole',
        deliveryRegion: 'Addis Ababa',
        deliveryAddress: 'Atlas, blue gate',
        fulfillmentType: 'Delivery',
        subtotalEtb: '2000.00',
        deliveryFeeEtb: '100.00',
        totalEtb: '2100.00',
        paymentMethod: 'COD',
        paymentTiming: 'post',
        stage: 'packed',
        ...over,
      })
      .returning();
    await ctx.db.insert(orderItems).values({
      orderId: order!.id,
      productId,
      productName: 'Latitude 5440',
      sku: 'LAT',
      quantity: 2,
      unitPriceEtb: '1000.00',
      lineTotalEtb: '2000.00',
      stockTaken: 2,
    });
    return orderNumber;
  }

  const ask = (orderNumbers: string[], driverId: string, extra: object = {}) =>
    post('/admin/delivery-requests', {
      orderNumbers,
      driverId,
      deliveryDate: today,
      ...extra,
    });

  async function request(
    orderNumbers: string[],
    driverId: string,
    extra: object = {},
  ): Promise<{ id: string; code: string }> {
    const res = await ask(orderNumbers, driverId, extra).expect(201);
    const code = String(res.body.link).split('/d/')[1]!;
    return { id: res.body.id, code };
  }

  const delivery = async (orderNumber: string) =>
    (await get(`/admin/orders/${orderNumber}`).expect(200)).body.delivery;

  /** Moves the hour back, as if it had passed. */
  const passTime = (id: string) =>
    ctx.db
      .update(deliveryRequests)
      .set({ expiresAt: new Date(Date.now() - 1_000) })
      .where(eq(deliveryRequests.id, id));

  async function drain(): Promise<Job[]> {
    const jobs: Job[] = [];
    const queue = {
      add: async (name: string, data: Record<string, unknown>) =>
        void jobs.push({ name, data }),
    } as unknown as Queue;
    await new OutboxDrainService(
      ctx.db,
      queue,
      new NotificationsService(ctx.db),
    ).drain();
    return jobs;
  }

  const deliveryOf = (job: Job, lastAttempt = true) => ({
    messageId: String(job.data.messageId),
    lastAttempt,
  });

  async function notices(): Promise<string[]> {
    const res = await get('/admin/notifications').expect(200);
    return res.body.items.map((item: { title: string }) => item.title);
  }

  it('takes an order from packed to delivered', async () => {
    const [a, b] = [await addOrder(), await addOrder()];
    const abebe = await addDriver('Abebe');
    expect(await delivery(a)).toMatchObject({
      status: 'needs_driver',
      attempts: 0,
      request: null,
    });

    const { id, code } = await request([a, b], abebe, { note: 'Call first' });
    expect(await delivery(a)).toMatchObject({
      status: 'waiting',
      problem: null,
      attempts: 1,
      request: { id, driverName: 'Abebe', smsStatus: 'queued' },
    });

    // Opening the link shows no customer details, and answers nothing.
    const before = await link(code).expect(200);
    expect(before.headers['cache-control']).toBe('no-store');
    expect(before.body).toMatchObject({
      status: 'waiting',
      note: 'Call first',
      orderCount: 2,
      itemCount: 4,
      areas: [{ name: 'Bole', orders: 2 }],
    });
    expect(before.body.secondsLeft).toBeGreaterThan(3_500);
    expect(JSON.stringify(before.body)).not.toMatch(/Hana|234567|Atlas/);
    expect((await delivery(a)).status).toBe('waiting');
    await post('/admin/orders/hand-over', { orderNumbers: [a] }).expect(409);

    const accepted = await answer(code, 'accept').expect(200);
    expect(accepted.body).toMatchObject({
      status: 'accepted',
      canWithdraw: true,
      orders: [
        {
          orderNumber: a,
          customerName: 'Hana Tesfaye',
          phone: '+251911234567',
          address: 'Atlas, blue gate',
          cashToCollectEtb: 2100,
          items: [{ productName: 'Latitude 5440', quantity: 2 }],
          handedOver: false,
        },
        { orderNumber: b },
      ],
    });
    // A second tap is fine.
    await answer(code, 'accept').expect(200);
    expect((await delivery(a)).status).toBe('driver_confirmed');

    await post('/admin/orders/hand-over', { orderNumbers: [a, b] }).expect(201);
    const order = (await get(`/admin/orders/${a}`)).body;
    expect(order).toMatchObject({
      stage: 'dispatched',
      shipment: { courierName: 'Abebe', expectedOn: today },
      delivery: { status: 'on_the_way' },
    });
    expect(await ctx.db.select().from(shipments)).toMatchObject([
      { deliveryRequestId: id },
      { deliveryRequestId: id },
    ]);
    // The driver has the packages, so only a call helps now.
    await answer(code, 'withdraw', { reason: 'Flat tyre' }).expect(409);
    await post(`/admin/delivery-requests/${id}/cancel`, {
      reason: 'Changed',
    }).expect(409);

    await post(`/admin/orders/${a}/deliver`).expect(201);
    const partly = await link(code).expect(200);
    expect(partly.body.orders).toHaveLength(1);
    await post(`/admin/orders/${b}/deliver`).expect(201);
    const done = await link(code).expect(200);
    expect(done.body.status).toBe('done');
    expect(JSON.stringify(done.body)).not.toMatch(/Hana|234567|Atlas/);
    await answer(code, 'decline').expect(409);
    expect((await delivery(a)).status).toBe('delivered');

    // The customer never sees how a driver was found.
    const tracked = await ctx.app
      .get(OrdersReadService)
      .lookup(a, '0911234567');
    expect(tracked.delivery).toBeNull();
    expect(JSON.stringify(tracked.events)).not.toContain('driver-');
  });

  it('asks for the right rights, and hides unknown links', async () => {
    const order = await addOrder();
    const driver = await addDriver('Abebe');
    const catalog = await staff('CATALOG');
    const body = {
      orderNumbers: [order],
      driverId: driver,
      deliveryDate: today,
    };
    await post('/admin/delivery-requests', body, catalog).expect(403);
    await post('/admin/orders/hand-over', body, catalog).expect(403);
    await ctx.http
      .get(`/admin/delivery-requests/drivers?date=${today}`)
      .expect(401);
    for (const code of ['x', 'a'.repeat(22), '..%2Fadmin']) {
      await link(code).expect(404);
      await answer(code, 'accept').expect(404);
    }
    const guesses = await Promise.all(
      Array.from({ length: 25 }, () => answer('b'.repeat(22), 'accept')),
    );
    expect(guesses.some((res) => res.status === 429)).toBe(true);
  });

  it('lists who can be asked first, and says why others cannot', async () => {
    const order = await addOrder();
    const busy = await addDriver('Abebe');
    const free = await addDriver('Biruk');
    const other = EVERY_DAY.filter((day) => day !== isoWeekday(today));
    const off = await addDriver('Alem', { availableDays: other });
    const away = await addDriver('Aster', { awayUntil: today });
    const inactive = await addDriver('Dawit');
    await patch(`/admin/drivers/${inactive}`, { active: false }).expect(200);
    const company = await post('/admin/delivery-companies', {
      name: 'Feres',
      phone: '6090',
      address: 'Bole',
      drivers: [
        {
          name: 'Kebede',
          phone: '0922000001',
          availableDays: EVERY_DAY,
          vehicle: { typeId: motorcycle, plate: '3-F1' },
        },
      ],
    }).expect(201);
    const companyId = company.body.company.id;
    await request([order], busy);

    const list = async (query = '') =>
      (
        await get(
          `/admin/delivery-requests/drivers?date=${today}${query}`,
        ).expect(200)
      ).body.items as {
        id: string;
        name: string;
        liveOrders: number;
        unavailable: string | null;
      }[];
    const all = await list();
    expect(all.map((row) => row.name)).toEqual([
      'Biruk',
      'Kebede',
      'Abebe',
      'Alem',
      'Aster',
    ]);
    expect(all.map((row) => row.liveOrders)).toEqual([0, 0, 1, 0, 0]);
    expect(all.slice(0, 3).every((row) => row.unavailable === null)).toBe(true);
    expect(all[3]!.unavailable).toMatch(/^Not available on /);
    expect(all[4]!.unavailable).toMatch(/^Away until /);

    expect((await list('&kind=self')).map((row) => row.id)).not.toContain(
      company.body.drivers[0].id,
    );
    expect(await list(`&companyId=${companyId}`)).toHaveLength(1);
    expect((await list('&q=biruk')).map((row) => row.id)).toEqual([free]);

    // The server refuses them too, not only the window.
    for (const id of [off, away, inactive]) {
      const refused = await ask([await addOrder()], id).expect(409);
      expect(refused.body.error.code).toBe('DRIVER_UNAVAILABLE');
    }
    // The delivery day counts, not today.
    const tomorrow = addDays(today, 1);
    await ask([await addOrder()], away, { deliveryDate: tomorrow }).expect(201);

    // A company that is switched off takes its drivers with it.
    await patch(`/admin/delivery-companies/${companyId}`, {
      active: false,
    }).expect(200);
    expect(await list(`&companyId=${companyId}`)).toHaveLength(0);
    await ask([await addOrder()], company.body.drivers[0].id).expect(409);
  });

  it('refuses orders that cannot be delivered now', async () => {
    const driver = await addDriver('Abebe');
    const packed = await addOrder();
    for (const over of [
      { stage: 'confirmed' as const },
      { fulfillmentType: 'In-store pickup' as const },
    ]) {
      const wrong = await addOrder(over);
      expect((await get(`/admin/orders/${wrong}`)).body.delivery).toBeNull();
      const res = await ask([packed, wrong], driver).expect(409);
      expect(res.body.error.code).toBe('ORDER_STAGE_INVALID');
    }
    await ask([packed, 'GIBE-2026-9'], driver).expect(404);
    await ask([packed], driver, { deliveryDate: addDays(today, -1) }).expect(
      400,
    );
    // All or nothing: the good order is still free.
    expect((await delivery(packed)).status).toBe('needs_driver');
  });

  it('never sends two drivers for one order', async () => {
    const [a, b] = [await addOrder(), await addOrder()];
    const [abebe, biruk] = [await addDriver('Abebe'), await addDriver('Biruk')];
    const both = await Promise.all([ask([a, b], abebe), ask([b, a], biruk)]);
    expect(both.map((res) => res.status).sort()).toEqual([201, 409]);
    expect(both.find((res) => res.status === 409)!.body.error.code).toBe(
      'DELIVERY_REQUEST_OPEN',
    );
  });

  it('changes the driver in one step', async () => {
    const [a, b] = [await addOrder(), await addOrder()];
    const [abebe, biruk] = [await addDriver('Abebe'), await addDriver('Biruk')];
    const first = await request([a, b], abebe);
    const waiting = { requestId: first.id, status: 'waiting' };

    // Nothing changes when the new driver cannot come.
    const away = await addDriver('Aster', { awayUntil: today });
    await ask([a], away, { replace: waiting }).expect(409);
    expect((await delivery(a)).request.driverName).toBe('Abebe');

    // Only the chosen order moves. Abebe never answered, so he gets no SMS.
    const second = await request([a], biruk, { replace: waiting });
    expect((await delivery(a)).request).toMatchObject({
      id: second.id,
      driverName: 'Biruk',
    });
    expect((await delivery(b)).request).toMatchObject({
      id: first.id,
      status: 'waiting',
    });
    expect((await link(first.code)).body.orderCount).toBe(1);

    // A driver who said yes a moment ago is not replaced by accident.
    await answer(first.code, 'accept').expect(200);
    await ask([b], biruk, { replace: waiting }).expect(409);
    expect((await delivery(b)).status).toBe('driver_confirmed');

    await request([b], biruk, {
      replace: { requestId: first.id, status: 'accepted' },
    });
    expect((await link(first.code)).body.status).toBe('cancelled');
    await answer(first.code, 'accept').expect(409);
    expect((await delivery(b)).request.driverName).toBe('Biruk');
    const released = (await drain()).filter(
      (job) => job.name === 'sms.driver-cancelled',
    );
    expect(released.map((job) => job.data)).toMatchObject([
      { requestId: first.id, orderNumbers: [b] },
    ]);

    // Another request's id frees nothing.
    await ask([b], abebe, { replace: waiting }).expect(409);
  });

  it('flags a driver who declines, and remembers it for the next choice', async () => {
    const order = await addOrder();
    const [abebe, biruk] = [await addDriver('Abebe'), await addDriver('Biruk')];
    const first = await request([order], abebe);
    const gone = await answer(first.code, 'decline', {
      reason: 'Too far',
    }).expect(200);
    expect(gone.body).toMatchObject({ status: 'declined' });
    expect(JSON.stringify(gone.body)).not.toMatch(/Hana|Atlas/);
    await answer(first.code, 'accept').expect(409);
    expect(await delivery(order)).toMatchObject({
      status: 'driver_problem',
      problem: 'declined',
      request: { reason: 'Too far', isCurrent: false },
    });

    const list = await get(
      `/admin/delivery-requests/drivers?date=${today}&orders=${order}`,
    ).expect(200);
    expect(
      list.body.items.map((row: { name: string; previousAnswer: string }) => [
        row.name,
        row.previousAnswer,
      ]),
    ).toEqual([
      ['Abebe', 'declined'],
      ['Biruk', null],
    ]);

    await request([order], biruk);
    expect(await delivery(order)).toMatchObject({
      status: 'waiting',
      attempts: 2,
      request: { driverName: 'Biruk' },
    });
    await drain();
    expect(await notices()).toEqual(['Driver declined, choose another']);
  });

  it('ends the link after the hour, with or without the worker', async () => {
    const order = await addOrder();
    const [abebe, biruk] = [await addDriver('Abebe'), await addDriver('Biruk')];
    const first = await request([order], abebe);
    await passTime(first.id);

    // The worker has not run yet.
    expect((await link(first.code)).body.status).toBe('expired');
    const late = await answer(first.code, 'accept').expect(409);
    expect(late.body.error).toMatchObject({
      code: 'DELIVERY_REQUEST_CLOSED',
      message: 'The time to answer has passed.',
    });
    expect(await delivery(order)).toMatchObject({
      status: 'driver_problem',
      problem: 'expired',
    });
    await post(`/admin/delivery-requests/${first.id}/confirm`).expect(409);
    const second = await request([order], biruk);
    expect(
      (await get(`/admin/delivery-requests/${first.id}`)).body.status,
    ).toBe('expired');

    // And with the worker, once.
    await passTime(second.id);
    const expiry = ctx.app.get(RequestExpiryService);
    await Promise.all([expiry.expireDue(), expiry.expireDue()]);
    expect((await delivery(order)).problem).toBe('expired');
    await drain();
    expect(await notices()).toEqual([
      'Driver did not answer, choose another',
      'Driver did not answer, choose another',
    ]);
  });

  it('decides once when accepting meets cancelling or the deadline', async () => {
    const driver = await addDriver('Abebe');
    for (let round = 0; round < 4; round += 1) {
      const [a, b] = [await addOrder(), await addOrder()];
      const { id, code } = await request([a, b], driver);
      const other =
        round % 2 === 0
          ? post(`/admin/delivery-requests/${id}/cancel`, { reason: 'Changed' })
          : answer(code, 'decline');
      const [accepted, second] = await Promise.all([
        answer(code, 'accept'),
        other,
      ]);
      const [row] = await ctx.db
        .select()
        .from(deliveryRequests)
        .where(eq(deliveryRequests.id, id));
      const current = await ctx.db.$count(
        deliveryRequestOrders,
        and(
          eq(deliveryRequestOrders.requestId, id),
          eq(deliveryRequestOrders.isCurrent, true),
        ),
      );
      if (row!.status === 'accepted') {
        expect([accepted.status, second.status]).toEqual([200, 409]);
        expect(current).toBe(2);
      } else {
        // Staff may also cancel right after the driver accepted.
        expect(second.status).toBe(200);
        expect(current).toBe(0);
      }
    }
  });

  it('survives order cancels and answers at the same time', async () => {
    const driver = await addDriver('Abebe');
    const numbers = await Promise.all(
      Array.from({ length: 6 }, () => addOrder()),
    );
    const { id, code } = await request(numbers, driver);
    const results = await Promise.all([
      ...numbers.map((number) =>
        post(`/admin/orders/${number}/cancel`, { reason: 'Customer asked' }),
      ),
      answer(code, 'accept'),
    ]);
    // A deadlock would be a 500.
    expect(results.every((res) => res.status < 500)).toBe(true);
    expect((await get(`/admin/delivery-requests/${id}`)).body.status).toBe(
      'cancelled',
    );
  });

  it('takes a cancelled order off the request and tells a confirmed driver', async () => {
    const [a, b] = [await addOrder(), await addOrder()];
    const { id, code } = await request([a, b], await addDriver('Abebe'));
    await answer(code, 'accept').expect(200);
    await drain();
    await post(`/admin/orders/${a}/cancel`, {
      reason: 'Customer asked',
    }).expect(201);
    const seen = await link(code).expect(200);
    expect(seen.body.orders).toMatchObject([{ orderNumber: b }]);

    const [job] = await drain();
    expect(job).toMatchObject({
      name: 'sms.driver-cancelled',
      data: { requestId: id, orderNumbers: [a] },
    });
    await ctx.app
      .get(SmsService)
      .sendDriverCancelled(id, [a], deliveryOf(job!));
    const [sms] = await ctx.db.select().from(smsMessages);
    expect(sms).toMatchObject({ templateKind: 'driver_cancelled' });
    expect(sms!.body).toContain(`order ${a} is cancelled`);

    await post(`/admin/orders/${b}/cancel`, {
      reason: 'Customer asked',
    }).expect(201);
    expect((await link(code)).body.status).toBe('cancelled');
  });

  it('says nothing to a driver who had not confirmed', async () => {
    const order = await addOrder();
    const { id, code } = await request([order], await addDriver('Abebe'));
    await drain();
    await post(`/admin/delivery-requests/${id}/cancel`, {
      reason: 'Wrong driver',
    }).expect(200);
    expect(await drain()).toEqual([]);
    expect((await link(code)).body).not.toHaveProperty('reason');
    expect(await delivery(order)).toMatchObject({ status: 'needs_driver' });
  });

  it('shows a new address, and warns staff to call', async () => {
    const order = await addOrder();
    const { code } = await request([order], await addDriver('Abebe'));
    await answer(code, 'accept').expect(200);
    expect((await delivery(order)).editedAfterConfirm).toBe(false);
    await patch(`/admin/orders/${order}/delivery`, {
      customerName: 'Hana Tesfaye',
      phone: '0911234567',
      deliveryAddress: 'Sarbet, green gate',
    }).expect(200);
    expect((await delivery(order)).editedAfterConfirm).toBe(true);
    expect((await link(code)).body.orders[0].address).toBe(
      'Sarbet, green gate',
    );
  });

  it('starts over after a failed delivery and announces the new driver', async () => {
    const order = await addOrder();
    const [abebe, biruk] = [await addDriver('Abebe'), await addDriver('Biruk')];
    const sms = ctx.app.get(SmsService);
    const texts: string[] = [];
    for (const driver of [abebe, biruk]) {
      const { code } = await request([order], driver);
      await answer(code, 'accept').expect(200);
      await post('/admin/orders/hand-over', { orderNumbers: [order] }).expect(
        201,
      );
      const job = (await drain()).find((row) => row.name === 'sms.send')!;
      await sms.sendForOrder(
        String(job.data.orderId),
        'dispatched',
        deliveryOf(job),
      );
      if (driver === abebe) {
        await post(`/admin/orders/${order}/not-delivered`, {
          reason: 'Nobody home',
        }).expect(201);
        expect(await delivery(order)).toMatchObject({
          status: 'needs_driver',
          attempts: 1,
        });
        expect((await link(code)).body.status).toBe('done');
      }
    }
    for (const row of await ctx.db.select().from(smsMessages)) {
      if (row.templateKind === 'dispatched') texts.push(row.body);
    }
    expect(texts).toHaveLength(2);
    expect(texts.join()).toMatch(/Abebe.*Biruk|Biruk.*Abebe/s);
  });

  it('lets a driver step back before the packages leave', async () => {
    const order = await addOrder();
    const { code } = await request([order], await addDriver('Abebe'));
    await answer(code, 'withdraw', { reason: 'Flat tyre' }).expect(409);
    await answer(code, 'accept').expect(200);
    await answer(code, 'withdraw', { reason: '' }).expect(400);
    await answer(code, 'withdraw', { reason: 'Flat tyre' }).expect(200);
    expect(await delivery(order)).toMatchObject({
      status: 'driver_problem',
      problem: 'withdrawn',
      request: { reason: 'Flat tyre' },
    });
  });

  it('takes back only what is still in the shop', async () => {
    const [a, b] = [await addOrder(), await addOrder()];
    const { id, code } = await request([a, b], await addDriver('Abebe'));
    await answer(code, 'accept').expect(200);
    await post('/admin/orders/hand-over', { orderNumbers: [a] }).expect(201);
    const rest = await post(`/admin/delivery-requests/${id}/cancel`, {
      reason: 'Too many',
    }).expect(200);
    expect(rest.body.status).toBe('accepted');
    expect((await delivery(a)).status).toBe('on_the_way');
    expect((await delivery(b)).status).toBe('needs_driver');
    expect((await link(code)).body.orders).toHaveLength(1);
  });

  it('confirms by phone, and lists what an inactive driver still has', async () => {
    const [a, b] = [await addOrder(), await addOrder()];
    const driver = await addDriver('Abebe');
    const first = await request([a], driver);
    const phone = await post(
      `/admin/delivery-requests/${first.id}/confirm`,
    ).expect(200);
    expect(phone.body).toMatchObject({
      status: 'accepted',
      confirmedByPhone: true,
    });
    expect((await link(first.code)).body.status).toBe('accepted');
    const second = await request([b], driver);

    const seen = await get(`/admin/drivers/${driver}`).expect(200);
    expect(seen.body.driver.liveOrders).toBe(2);
    expect(seen.body.live).toMatchObject([
      { orderNumber: a, requestStatus: 'accepted' },
      { orderNumber: b, requestStatus: 'waiting' },
    ]);
    await patch(`/admin/drivers/${driver}`, { active: false }).expect(200);
    await answer(second.code, 'accept').expect(409);
  });

  it('writes the SMS, hides the code, and never moves the deadline', async () => {
    const order = await addOrder();
    const { id, code } = await request([order], await addDriver('Abebe'));
    const sent: { to: string; text: string }[] = [];
    let problem: Error | null = null;
    const provider: SmsProvider = {
      name: 'fake',
      send: async (message) => {
        if (problem) throw problem;
        sent.push(message);
        return { status: 'sent', messageId: 'm-1' };
      },
    };
    const sms = new SmsService(
      ctx.db,
      ctx.env,
      provider,
      new NotificationsService(ctx.db),
    );
    const [job] = await drain();
    expect(job).toMatchObject({
      name: 'sms.driver-request',
      data: { requestId: id },
    });

    // The provider is down, so the queue tries again with the same message.
    problem = new Error('timeout');
    await expect(
      sms.sendDriverRequest(id, deliveryOf(job!, false)),
    ).rejects.toThrow('timeout');
    problem = null;
    await sms.sendDriverRequest(id, deliveryOf(job!));
    await sms.sendDriverRequest(id, deliveryOf(job!));
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toMatch(
      /^Gibe: 1 order to deliver on \w{3} \d+ \w{3}\. Please answer before \d+:\d\d [AP]M: http:\/\/localhost:3001\/d\//,
    );
    expect(sent[0]!.text).toContain(code);
    // One SMS holds 160 characters.
    expect(sent[0]!.text.length).toBeLessThanOrEqual(160);

    const rows = await ctx.db.select().from(smsMessages);
    expect(rows).toMatchObject([
      { providerStatus: 'sent', providerMessageId: 'm-1', error: null },
    ]);
    expect(JSON.stringify(rows)).not.toContain(code);
    expect(
      JSON.stringify(await ctx.db.select().from(deliveryRequests)),
    ).not.toContain(code);

    // Not twice in a minute, and the deadline stays.
    const resend = `/admin/delivery-requests/${id}/resend`;
    await post(resend).expect(409);
    const asked = await ctx.db
      .update(deliveryRequests)
      .set({ updatedAt: new Date(Date.now() - 61_000) })
      .where(eq(deliveryRequests.id, id))
      .returning();
    const again = await post(resend).expect(200);
    expect(again.body.expiresAt).toBe(asked[0]!.expiresAt.toISOString());
    expect(again.body.link).toContain(code);

    // Refused by the provider: staff see it on the order.
    problem = new SmsRejectedError('Unknown number');
    const [retry] = await drain();
    await sms.sendDriverRequest(id, deliveryOf(retry!, false));
    expect(await delivery(order)).toMatchObject({
      status: 'driver_problem',
      problem: 'sms_failed',
      request: { isCurrent: true, smsStatus: 'failed' },
    });
    expect(await notices()).toContain('The SMS to the driver was not sent');
    // The driver may still answer, for example after a call.
    await answer(code, 'accept').expect(200);
    // Too late to ask: nothing more is sent.
    problem = null;
    await sms.sendDriverRequest(id, {
      messageId: randomUUID(),
      lastAttempt: true,
    });
    expect(sent).toHaveLength(1);
  });

  it('keeps the history of an order in one place', async () => {
    const order = await addOrder();
    const { code } = await request([order], await addDriver('Abebe'));
    await answer(code, 'accept').expect(200);
    await answer(code, 'withdraw', { reason: 'Flat tyre' }).expect(200);
    const events = await ctx.db
      .select()
      .from(orderEvents)
      .orderBy(orderEvents.createdAt);
    expect(
      events.map(({ type, detail, isPrivate }) => [type, detail, isPrivate]),
    ).toEqual([
      ['driver-requested', 'Abebe', true],
      ['driver-confirmed', 'Abebe', true],
      ['driver-problem', 'Abebe cannot make it: Flat tyre', true],
    ]);
  });

  it('counts every driver step for the dashboard and the menu', async () => {
    const drivers = {
      abebe: await addDriver('Abebe'),
      biruk: await addDriver('Biruk'),
    };
    const packed = (hour: number) =>
      addOrder({ packedAt: new Date(`2026-01-01T0${hour}:00:00Z`) });
    const fresh = await packed(1);
    const declined = await packed(2);
    const expired = await packed(3);
    const cancelled = await packed(4);
    const waiting = await packed(5);
    const noSms = await packed(6);
    const today1 = await packed(7);
    const later = await packed(8);
    const left = await packed(9);
    await addOrder({ fulfillmentType: 'In-store pickup' });
    await addOrder({ stage: 'confirmed' });

    await answer((await request([declined], drivers.abebe)).code, 'decline');
    await passTime((await request([expired], drivers.abebe)).id);
    const taken = await request([cancelled], drivers.abebe);
    await post(`/admin/delivery-requests/${taken.id}/cancel`, {
      reason: 'Wrong driver',
    }).expect(200);
    const open = await request([waiting], drivers.abebe);
    const unsent = await request([noSms], drivers.biruk);
    await ctx.db.insert(smsMessages).values({
      deliveryRequestId: unsent.id,
      phone: '+251911000000',
      templateKind: 'driver_request',
      body: 'x',
      provider: 'fake',
      providerStatus: 'failed',
    });
    for (const [order, date] of [
      [today1, today],
      [later, addDays(today, 2)],
      [left, today],
    ] as const) {
      const { code } = await request([order], drivers.biruk, {
        deliveryDate: date,
      });
      await answer(code, 'accept').expect(200);
    }
    await post('/admin/orders/hand-over', { orderNumbers: [left] }).expect(201);

    const { queue } = (await get('/admin/dashboard').expect(200)).body;
    const [row] = await ctx.db
      .select()
      .from(deliveryRequests)
      .where(eq(deliveryRequests.id, open.id));
    expect(queue).toMatchObject({
      pack: 1,
      needsDriver: 4,
      needsDriverOldestAt: '2026-01-01T01:00:00.000Z',
      refused: 2,
      waitingDriver: 2,
      waitingDriverDueAt: row!.expiresAt.toISOString(),
      smsFailed: 1,
      handOver: 2,
      handOverToday: 1,
      pickup: 1,
      onTheWay: 1,
      applications: 0,
      feedback: 0,
    });
    // The same orders, as their own pages show them.
    const states = await Promise.all(
      [fresh, declined, expired, cancelled, waiting, noSms, today1, later].map(
        async (order) => {
          const { status, problem } = await delivery(order);
          return problem ?? status;
        },
      ),
    );
    expect(states).toEqual([
      'needs_driver',
      'declined',
      'expired',
      'needs_driver',
      'waiting',
      'sms_failed',
      'driver_confirmed',
      'driver_confirmed',
    ]);
    // Everything but the driver who still has time to answer.
    const work = await get('/admin/work').expect(200);
    expect(work.body.dispatch).toBe(9);

    const catalog = await staff('CATALOG');
    const limited = await get('/admin/dashboard', catalog).expect(200);
    expect(limited.body.queue.applications).toBeNull();
  });

  it('reports what every driver did', async () => {
    const abebe = await addDriver('Abebe');
    await addDriver('Never asked');
    const company = await post('/admin/delivery-companies', {
      name: 'Feres',
      phone: '6090',
      address: 'Bole',
      drivers: [
        {
          name: 'Sara',
          phone: '0922000001',
          availableDays: EVERY_DAY,
          vehicle: { typeId: motorcycle, plate: '3-F1' },
        },
      ],
    }).expect(201);
    const [sara] = await ctx.db
      .select()
      .from(drivers)
      .where(eq(drivers.companyId, company.body.company.id));
    const made = await addOrder();
    const returned = await addOrder();
    const other = await addOrder();

    const both = await request([made, returned], sara!.id);
    await ctx.db
      .update(deliveryRequests)
      .set({ createdAt: new Date(Date.now() - 6 * 60_000) })
      .where(eq(deliveryRequests.id, both.id));
    await answer(both.code, 'accept').expect(200);
    await post('/admin/orders/hand-over', {
      orderNumbers: [made, returned],
    }).expect(201);
    await post(`/admin/orders/${made}/deliver`, { cashCollected: true }).expect(
      201,
    );
    await post(`/admin/orders/${returned}/not-delivered`, {
      reason: 'Nobody home',
    }).expect(201);
    await answer((await request([other], abebe)).code, 'decline').expect(200);
    await passTime((await request([other], abebe)).id);
    // Entered by staff after a call, so it says nothing about the speed.
    const called = await request([other], sara!.id);
    await post(`/admin/delivery-requests/${called.id}/confirm`).expect(200);

    const report = async (path: string) =>
      (await get(`/admin/reports/${path}`).expect(200)).body;
    const all = await report('drivers');
    expect(all.rows).toHaveLength(2);
    expect(all.rows[0]).toMatchObject({
      name: 'Sara',
      company: 'Feres',
      asked: 2,
      accepted: 2,
      rate: 100,
      sent: 2,
      delivered: 1,
      failed: 1,
    });
    expect(all.rows[0].answerMinutes).toBeCloseTo(6, 0);
    expect(all.rows[1]).toMatchObject({
      name: 'Abebe',
      company: 'Self',
      asked: 2,
      accepted: 0,
      declined: 1,
      noAnswer: 1,
      rate: 0,
      delivered: 0,
      lastAt: null,
    });
    expect(all.totals).toMatchObject({ asked: 4, delivered: 1 });

    const feres = await report('deliveries?q=feres');
    expect(feres.total).toBe(2);
    expect(feres.totals).toMatchObject({ fee: '100.00' });
    const row = (order: string) =>
      feres.rows.find(
        (item: { orderNumber: string }) => item.orderNumber === order,
      );
    expect(row(made)).toMatchObject({
      driver: 'Sara',
      state: 'Delivered',
      expectedOn: today,
      fee: '100.00',
    });
    expect(row(returned)).toMatchObject({
      state: 'Not delivered',
      reason: 'Nobody home',
      fee: null,
    });
    // Every column can be sorted by, and another period is empty.
    for (const name of ['drivers', 'deliveries']) {
      for (const { key } of REPORT_TABLES[name as 'drivers'].columns) {
        const { rows } = await report(`${name}?sort=${key}`);
        for (const item of rows) expect(item, name).toHaveProperty(key);
      }
      const before = await report(`${name}?from=2025-01-01&to=2025-01-31`);
      expect(before.total).toBe(0);
    }
  });

  it('closes dead links, and keeps the ones a driver still needs', async () => {
    const abebe = await addDriver('Abebe');
    const cleanup = ctx.app.get(RequestCleanupService);
    const change = (
      id: string,
      values: Partial<typeof deliveryRequests.$inferInsert>,
    ) =>
      ctx.db
        .update(deliveryRequests)
        .set(values)
        .where(eq(deliveryRequests.id, id));
    const old = new Date(Date.now() - 25 * 3_600_000);

    const waiting = await request([await addOrder()], abebe);
    const justDeclined = await request([await addOrder()], abebe);
    await answer(justDeclined.code, 'decline').expect(200);
    const declined = await request([await addOrder()], abebe);
    await answer(declined.code, 'decline').expect(200);
    await change(declined.id, { updatedAt: old });
    // Three days late is still a delivery. Four is a link nobody closed.
    const late = await request([await addOrder()], abebe);
    const forgotten = await request([await addOrder()], abebe);
    const finished = await request([await addOrder()], abebe);
    for (const { code } of [late, forgotten, finished]) {
      await answer(code, 'accept').expect(200);
    }
    await change(late.id, { deliveryDate: addDays(today, -3) });
    await change(forgotten.id, { deliveryDate: addDays(today, -4) });
    await change(finished.id, { deliveryDate: addDays(today, -1) });
    await ctx.db
      .update(deliveryRequestOrders)
      .set({ isCurrent: false })
      .where(eq(deliveryRequestOrders.requestId, finished.id));

    // The clock ends it, before any cleanup.
    await link(forgotten.code).expect(404);
    await answer(forgotten.code, 'withdraw', { reason: 'x' }).expect(404);
    const page = await get(`/admin/delivery-requests/${forgotten.id}`);
    expect(page.body).toMatchObject({ status: 'accepted', link: null });
    await link(declined.code).expect(200);

    expect(await cleanup.clean()).toEqual({ links: 3, requests: 0 });
    for (const { code } of [declined, forgotten, finished]) {
      await link(code).expect(404);
    }
    for (const [{ code }, status] of [
      [waiting, 'waiting'],
      [justDeclined, 'declined'],
      [late, 'accepted'],
    ] as const) {
      expect((await link(code).expect(200)).body.status).toBe(status);
    }
    expect(await cleanup.clean()).toEqual({ links: 0, requests: 0 });
  });

  it('deletes requests that led to nothing, and keeps their counts', async () => {
    const [abebe, biruk] = [await addDriver('Abebe'), await addDriver('Biruk')];
    const cleanup = ctx.app.get(RequestCleanupService);
    const done = await addOrder();
    const open = await addOrder();

    const refused = await request([done], abebe);
    await ctx.db
      .update(deliveryRequests)
      .set({ createdAt: new Date(Date.now() - 4 * 60_000) })
      .where(eq(deliveryRequests.id, refused.id));
    await answer(refused.code, 'decline').expect(200);
    await passTime((await request([done], abebe)).id);
    const taken = await request([done], biruk);
    await answer(taken.code, 'accept').expect(200);
    await post('/admin/orders/hand-over', { orderNumbers: [done] }).expect(201);
    await post(`/admin/orders/${done}/deliver`, { cashCollected: true }).expect(
      201,
    );
    // Its order is still open, so staff must see who refused it.
    await answer((await request([open], abebe)).code, 'decline').expect(200);
    await ctx.db.insert(smsMessages).values({
      deliveryRequestId: refused.id,
      phone: '+251911000000',
      templateKind: 'driver_request',
      body: 'x',
      provider: 'fake',
    });
    await ctx.app.get(RequestExpiryService).expireDue();

    const figures = async () => {
      const report = await get('/admin/reports/drivers').expect(200);
      const page = await get(`/admin/drivers/${abebe}`).expect(200);
      return { report: report.body, stats: page.body.stats };
    };
    const before = await figures();
    expect(before.stats).toMatchObject({ declined: 2, noAnswer: 1 });
    // Too young.
    expect((await cleanup.clean()).requests).toBe(0);
    await ctx.db
      .update(deliveryRequests)
      .set({ updatedAt: new Date(Date.now() - 8 * 86_400_000) });
    // Two workers at once still count every request once.
    const runs = await Promise.all([cleanup.clean(), cleanup.clean()]);
    expect(runs[0].requests + runs[1].requests).toBe(2);

    const left = await ctx.db.select().from(deliveryRequests);
    expect(left.map((row) => row.status).toSorted()).toEqual([
      'accepted',
      'declined',
    ]);
    expect(await ctx.db.select().from(smsMessages)).toHaveLength(0);
    expect(await figures()).toEqual(before);
    expect(await delivery(open)).toMatchObject({ problem: 'declined' });
    expect((await delivery(done)).status).toBe('delivered');
    const january = await get(
      '/admin/reports/drivers?from=2025-01-01&to=2025-01-31',
    ).expect(200);
    expect(january.body.total).toBe(0);
  });

  it('deletes licences that no form ever used', async () => {
    const upload = async () => {
      const res = await post('/admin/drivers/licences', {
        mimeType: 'application/pdf',
        byteSize: 15,
      }).expect(201);
      await fetch(res.body.uploadUrl, {
        method: 'PUT',
        headers: res.body.headers,
        body: Buffer.from('%PDF-1.4\n%%EOF\n'),
      });
      return res.body.id as string;
    };
    const [used, unused] = [await upload(), await upload()];
    await addDriver('Abebe', { licenceId: used });
    const media = ctx.app.get(MediaService);
    await media.sweepUnusedUploads();
    expect(await ctx.db.select().from(mediaFiles)).toHaveLength(2);

    const link = await media.signedPrivateUpload('driver_licence', unused);
    expect((await fetch(link.url)).status).toBe(200);
    await media.sweepUnusedUploads(new Date(Date.now() + 25 * 3_600_000));
    expect(await ctx.db.select().from(mediaFiles)).toMatchObject([
      { id: used },
    ]);
    expect((await fetch(link.url)).status).toBe(404);
    expect(await ctx.db.select().from(drivers)).toMatchObject([
      { licenceMediaId: used },
    ]);
  });
});
