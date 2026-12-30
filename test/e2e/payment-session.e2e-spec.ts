import { randomUUID } from 'node:crypto';
import { desc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addisToday } from '../../src/common/time/addis-today.js';
import {
  bankAccounts,
  bankReceipts,
  categories,
  orders,
  outboxEvents,
  payments,
  products,
  refunds,
  stockReservations,
  storeSettings,
} from '../../src/database/schema/index.js';
import { ChapaClient } from '../../src/modules/payments/chapa.client.js';
import { PaymentSessionService } from '../../src/modules/payments/payment-session.service.js';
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
const SIX_HOURS = 6 * 60 * 60;

describe('Payment before or after delivery (e2e)', () => {
  let ctx: TestAppContext;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  beforeEach(async () => {
    await ctx.resetState();
    await seedAccessControl(ctx.db);
  });

  afterAll(async () => {
    await ctx.close();
  });

  async function addProduct(
    over: Partial<typeof products.$inferInsert> = {},
  ): Promise<string> {
    const sku = `SKU-${randomUUID().slice(0, 8)}`;
    const [row] = await ctx.db
      .insert(products)
      .values({
        name: 'Latitude 5440',
        slug: sku.toLowerCase(),
        sku,
        status: 'active',
        priceEtb: '45000.00',
        stockQty: 2,
        ...over,
      })
      .returning();
    return row!.id;
  }

  /** Pay on delivery is offered up to 15 km. */
  const addZone = (codAllowed = true) =>
    addPlace(ctx.db, { meters: codAllowed ? 9_200 : 20_000 });

  async function shopper(...productIds: string[]): Promise<string> {
    const registered = await ctx.http
      .post('/auth/register')
      .set('Origin', ORIGIN)
      .send({
        fullName: 'Hana Tesfaye',
        email: `shopper.${randomUUID()}@gibe.et`,
        password: 'super-secure-password',
      })
      .expect(201);
    const cookie = Object.values(
      extractCookies(registered.headers['set-cookie']),
    )
      .map((item) => item.raw.split(';')[0])
      .join('; ');
    for (const productId of productIds) await addToCart(cookie, productId);
    return cookie;
  }

  async function addToCart(cookie: string, productId: string) {
    await ctx.http
      .post('/cart/items')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ productId, quantity: 1 })
      .expect(201);
  }

  function place(
    cookie: string,
    placeId: string,
    extras: Record<string, unknown>,
    key = randomUUID(),
  ) {
    return ctx.http
      .post('/checkout')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .set('Idempotency-Key', key)
      .send({
        name: 'Hana Tesfaye',
        phone: '0911234567',
        placeId,
        address: 'Bole Atlas',
        ...extras,
      });
  }

  function post(cookie: string, path: string, body: object = {}) {
    return ctx.http
      .post(path)
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send(body);
  }

  const pay = (cookie: string, orderNumber: string, paymentMethod: string) =>
    post(cookie, `/me/orders/${orderNumber}/pay`, { paymentMethod });

  async function addBankAccount(): Promise<string> {
    const [row] = await ctx.db
      .insert(bankAccounts)
      .values({
        bankCode: 'cbe',
        bankName: 'Commercial Bank of Ethiopia',
        accountName: 'Gibe Market PLC',
        accountNumber: '1000123456789',
      })
      .returning();
    return row!.id;
  }

  async function localPay(orderNumber: string, txRef: string) {
    return ctx.http
      .post(`/orders/${orderNumber}/local-pay`)
      .set('Origin', ORIGIN)
      .send({ txRef })
      .expect(201);
  }

  async function staff(): Promise<string> {
    await createStaffUser(ctx.db, ctx.env, {
      email: 'admin@gibe.et',
      password: 'admin-password-1234',
    });
    const login = await ctx.http
      .post('/admin/auth/login')
      .set('Origin', ORIGIN)
      .send({ email: 'admin@gibe.et', password: 'admin-password-1234' })
      .expect(200);
    return firstCookiePair(login.headers['set-cookie']);
  }

  async function stock(productId: string) {
    const [row] = await ctx.db
      .select({ stock: products.stockQty, reserved: products.reservedQty })
      .from(products)
      .where(eq(products.id, productId));
    return row!;
  }

  async function order(orderNumber: string) {
    const [row] = await ctx.db
      .select()
      .from(orders)
      .where(eq(orders.orderNumber, orderNumber));
    return row!;
  }

  /** Moves the deadline into the past on the order and its holds. */
  async function runOutOfTime(orderNumber: string) {
    const past = new Date(Date.now() - 1000);
    const { id } = await order(orderNumber);
    await ctx.db
      .update(orders)
      .set({ reservationExpiresAt: past })
      .where(eq(orders.id, id));
    await ctx.db
      .update(stockReservations)
      .set({ expiresAt: past })
      .where(eq(stockReservations.orderId, id));
  }

  const expireDue = () => ctx.app.get(PaymentSessionService).expireDue();

  describe('pay before delivery', () => {
    it('confirms the order first and gives six hours to pay', async () => {
      const productId = await addProduct();
      const cookie = await shopper(productId);
      const placed = await place(cookie, await addZone(), {
        paymentTiming: 'pre',
      });

      expect(placed.status, JSON.stringify(placed.body)).toBe(201);
      expect(placed.body).toMatchObject({
        checkoutUrl: '',
        paymentStatus: 'pending',
        paymentTiming: 'pre',
      });
      expect(placed.body.paymentSecondsLeft).toBeGreaterThan(SIX_HOURS - 30);
      expect(placed.body.paymentSecondsLeft).toBeLessThanOrEqual(SIX_HOURS);
      expect(await stock(productId)).toEqual({ stock: 2, reserved: 1 });

      const cart = await ctx.http.get('/cart').set('Cookie', cookie);
      expect(cart.body.items).toHaveLength(0);

      const pending = await ctx.http
        .get('/me/pending-payments')
        .set('Cookie', cookie)
        .expect(200);
      expect(pending.body.items).toHaveLength(1);
      expect(pending.body.items[0]).toMatchObject({
        orderNumber: placed.body.orderNumber,
        totalEtb: '45250.00',
      });
    });

    it('returns the same order for a repeated request', async () => {
      const productId = await addProduct();
      const cookie = await shopper(productId);
      const zone = await addZone();
      const key = randomUUID();
      const first = await place(cookie, zone, { paymentTiming: 'pre' }, key);
      await ctx.redis.flushdb();
      const again = await place(cookie, zone, { paymentTiming: 'pre' }, key);
      expect(again.body.orderNumber).toBe(first.body.orderNumber);
      expect(await ctx.db.select().from(orders)).toHaveLength(1);
      expect(await stock(productId)).toEqual({ stock: 2, reserved: 1 });
    });

    it('takes payment later and keeps a cart filled in the meantime', async () => {
      const productId = await addProduct();
      const other = await addProduct({ name: 'Mouse', priceEtb: '900.00' });
      const cookie = await shopper(productId);
      const placed = await place(cookie, await addZone(), {
        paymentTiming: 'pre',
      });
      await addToCart(cookie, other);

      const started = await pay(cookie, placed.body.orderNumber, 'TELEBIRR');
      expect(started.status, JSON.stringify(started.body)).toBe(201);
      expect(started.body.checkoutUrl).toContain('localPay=1');
      const receipt = await localPay(
        placed.body.orderNumber,
        started.body.txRef,
      );
      expect(receipt.body.paymentStatus).toBe('success');

      expect(await stock(productId)).toEqual({ stock: 1, reserved: 0 });
      const cart = await ctx.http.get('/cart').set('Cookie', cookie);
      expect(cart.body.items).toHaveLength(1);

      const mine = await ctx.http
        .get(`/me/orders/${placed.body.orderNumber}`)
        .set('Cookie', cookie)
        .expect(200);
      expect(mine.body).toMatchObject({
        paymentState: 'paid',
        paymentMethod: 'TELEBIRR',
        paymentDueAt: null,
      });
      const refused = await pay(cookie, placed.body.orderNumber, 'CHAPA');
      expect(refused.status).toBe(409);
    });

    it('lets the customer switch between Chapa and bank transfer', async () => {
      const cookie = await shopper(await addProduct());
      const placed = await place(cookie, await addZone(), {
        paymentTiming: 'pre',
      });
      const { orderNumber } = placed.body;
      const chapa = await pay(cookie, orderNumber, 'CHAPA');
      const same = await pay(cookie, orderNumber, 'CBE');
      expect(same.body.txRef).toBe(chapa.body.txRef);

      const bank = await pay(cookie, orderNumber, 'BANK_TRANSFER');
      expect(bank.status).toBe(201);
      expect(bank.body.checkoutUrl).toBe('');
      expect(bank.body.txRef).not.toBe(chapa.body.txRef);

      const back = await pay(cookie, orderNumber, 'CHAPA');
      expect(back.body.checkoutUrl).toContain('localPay=1');
      const rows = await ctx.db.select().from(payments);
      expect(rows.filter((row) => row.status === 'pending')).toHaveLength(1);
    });

    it('opens one Chapa checkout for a double click', async () => {
      const cookie = await shopper(await addProduct());
      const placed = await place(cookie, await addZone(), {
        paymentTiming: 'pre',
      });
      const results = await Promise.all([
        pay(cookie, placed.body.orderNumber, 'CHAPA'),
        pay(cookie, placed.body.orderNumber, 'CHAPA'),
      ]);
      expect(results.map((item) => item.status)).toEqual([201, 201]);
      expect(results[0]!.body.txRef).toBe(results[1]!.body.txRef);
      expect(await ctx.db.select().from(payments)).toHaveLength(1);
    });

    it('starts a new attempt after Chapa could not open', async () => {
      const cookie = await shopper(await addProduct());
      const placed = await place(cookie, await addZone(), {
        paymentTiming: 'pre',
      });
      const chapa = ctx.app.get(ChapaClient);
      const original = chapa.initialize.bind(chapa);
      chapa.initialize = () => Promise.reject(new Error('Chapa is down'));
      try {
        const failed = await pay(cookie, placed.body.orderNumber, 'CHAPA');
        expect(failed.status).toBe(503);
      } finally {
        chapa.initialize = original;
      }
      const retried = await pay(cookie, placed.body.orderNumber, 'CHAPA');
      expect(retried.status).toBe(201);
      expect(retried.body.txRef).not.toBe(placed.body.txRef);
    });

    it('hides the order from other customers', async () => {
      const cookie = await shopper(await addProduct());
      const placed = await place(cookie, await addZone(), {
        paymentTiming: 'pre',
      });
      const stranger = await shopper();
      const refused = await pay(stranger, placed.body.orderNumber, 'CHAPA');
      expect(refused.status).toBe(404);
      await ctx.http
        .post(`/me/orders/${placed.body.orderNumber}/pay`)
        .set('Origin', ORIGIN)
        .send({ paymentMethod: 'CHAPA' })
        .expect(401);
    });

    it('expires an unpaid order and puts the units back on sale', async () => {
      const productId = await addProduct({ stockQty: 1 });
      const zone = await addZone();
      const cookie = await shopper(productId);
      const placed = await place(cookie, zone, { paymentTiming: 'pre' });
      await expireDue();
      expect((await order(placed.body.orderNumber)).stage).toBe('new');

      await runOutOfTime(placed.body.orderNumber);
      const late = await pay(cookie, placed.body.orderNumber, 'CHAPA');
      expect(late.status).toBe(409);
      expect(late.body.error.code).toBe('PAYMENT_SESSION_EXPIRED');

      await Promise.all([expireDue(), expireDue()]);
      expect(await stock(productId)).toEqual({ stock: 1, reserved: 0 });
      const mine = await ctx.http
        .get(`/me/orders/${placed.body.orderNumber}`)
        .set('Cookie', cookie);
      expect(mine.body).toMatchObject({
        stage: 'cancelled',
        paymentState: 'expired',
      });
      const topics = await ctx.db.select().from(outboxEvents);
      expect(
        topics.filter((row) => row.topic === 'order.expired'),
      ).toHaveLength(1);

      const next = await place(await shopper(productId), zone, {
        paymentTiming: 'pre',
        phone: '0911987654',
      });
      expect(next.status).toBe(201);
    });

    it('keeps an order paid at Chapa when the webhook was lost', async () => {
      const cookie = await shopper(await addProduct());
      const placed = await place(cookie, await addZone(), {
        paymentTiming: 'pre',
      });
      const started = await pay(cookie, placed.body.orderNumber, 'CHAPA');
      await ctx.app.get(ChapaClient).markLocalPaid(started.body.txRef);
      await runOutOfTime(placed.body.orderNumber);
      await expireDue();
      expect(await order(placed.body.orderNumber)).toMatchObject({
        stage: 'new',
        paymentStatus: 'success',
      });
    });

    it('opens a refund when money arrives after the order expired', async () => {
      const productId = await addProduct();
      const cookie = await shopper(productId);
      const placed = await place(cookie, await addZone(), {
        paymentTiming: 'pre',
      });
      const started = await pay(cookie, placed.body.orderNumber, 'CHAPA');
      await runOutOfTime(placed.body.orderNumber);
      await expireDue();
      await localPay(placed.body.orderNumber, started.body.txRef);
      await localPay(placed.body.orderNumber, started.body.txRef);

      expect(await order(placed.body.orderNumber)).toMatchObject({
        stage: 'cancelled',
        paymentStatus: 'success',
      });
      const rows = await ctx.db.select().from(refunds);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        status: 'requested',
        amountEtb: '45250.00',
      });
      expect(await stock(productId)).toEqual({ stock: 2, reserved: 0 });
    });

    it('records a second payment without charging stock twice', async () => {
      const productId = await addProduct();
      const cookie = await shopper(productId);
      const placed = await place(cookie, await addZone(), {
        paymentTiming: 'pre',
      });
      const { orderNumber } = placed.body;
      const first = await pay(cookie, orderNumber, 'CHAPA');
      await pay(cookie, orderNumber, 'BANK_TRANSFER');
      const second = await pay(cookie, orderNumber, 'CHAPA');
      const chapa = ctx.app.get(ChapaClient);
      await localPay(orderNumber, second.body.txRef);
      await chapa.markLocalPaid(first.body.txRef);
      await ctx.http.get(`/orders/tx/${first.body.txRef}/payment`).expect(200);
      await ctx.http.get(`/orders/tx/${first.body.txRef}/payment`).expect(200);

      expect(await stock(productId)).toEqual({ stock: 1, reserved: 0 });
      const topics = await ctx.db.select().from(outboxEvents);
      expect(
        topics.filter((row) => row.topic === 'payment.duplicate'),
      ).toHaveLength(1);
    });

    it('pauses the clock for bank proof and restarts it after a rejection', async () => {
      const productId = await addProduct();
      const cookie = await shopper(productId);
      const placed = await place(cookie, await addZone(), {
        paymentTiming: 'pre',
      });
      const { orderNumber } = placed.body;
      await pay(cookie, orderNumber, 'BANK_TRANSFER');
      const proof = {
        phone: '0911234567',
        bankAccountId: await addBankAccount(),
        transferReference: 'FT26363ABC12',
      };
      const sent = await post(
        cookie,
        `/orders/${orderNumber}/receipt/reference`,
        proof,
      );
      expect(sent.status, JSON.stringify(sent.body)).toBe(201);
      const [saved] = await ctx.db.select().from(bankReceipts);
      expect(saved).toMatchObject({
        bankCode: 'cbe',
        bankName: 'Commercial Bank of Ethiopia, 1000123456789',
        transferReference: 'FT26363ABC12',
      });

      await ctx.db
        .update(orders)
        .set({ reservationExpiresAt: new Date(Date.now() - 1000) });
      await expireDue();
      expect((await order(orderNumber)).stage).toBe('new');
      expect((await pay(cookie, orderNumber, 'CHAPA')).status).toBe(409);

      const admin = await staff();
      const [payment] = await ctx.db.select().from(payments);
      const rejected = await post(
        admin,
        `/admin/payments/${payment!.id}/reject-bank`,
        { reason: 'Reference not found' },
      );
      expect(rejected.status, JSON.stringify(rejected.body)).toBe(201);
      expect(await stock(productId)).toEqual({ stock: 2, reserved: 1 });
      const mine = await ctx.http
        .get(`/me/orders/${orderNumber}`)
        .set('Cookie', cookie);
      expect(mine.body.paymentState).toBe('payable');
      expect(mine.body.paymentSecondsLeft).toBeGreaterThan(SIX_HOURS - 30);

      await pay(cookie, orderNumber, 'BANK_TRANSFER');
      await post(cookie, `/orders/${orderNumber}/receipt/reference`, {
        ...proof,
        // A rejected code can be sent again.
        transferReference: 'ft26363-abc12',
      }).expect(201);
      const [second] = await ctx.db
        .select()
        .from(payments)
        .orderBy(desc(payments.createdAt));
      await post(admin, `/admin/payments/${second!.id}/approve-bank`).expect(
        201,
      );
      expect((await order(orderNumber)).paymentStatus).toBe('success');
      expect(await stock(productId)).toEqual({ stock: 1, reserved: 0 });
    });

    it('refuses a wrong transaction ID, and one that paid another order', async () => {
      const bankAccountId = await addBankAccount();
      const zone = await addZone();
      const send = async (
        transferReference: string,
        account = bankAccountId,
      ) => {
        const cookie = await shopper(await addProduct());
        const { orderNumber } = (
          await place(cookie, zone, { paymentTiming: 'pre' })
        ).body;
        await pay(cookie, orderNumber, 'BANK_TRANSFER');
        return post(cookie, `/orders/${orderNumber}/receipt/reference`, {
          phone: '0911234567',
          bankAccountId: account,
          transferReference,
        });
      };
      const wrong = await send('FT26363');
      expect(wrong.status).toBe(400);
      expect(wrong.body.error.code).toBe('PAYMENT_REFERENCE_INVALID');
      expect((await send('FT26363ABC12', randomUUID())).status).toBe(404);
      expect((await send('FT26363ABC12')).status).toBe(201);
      const again = await send('ft26363 abc12');
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe('PAYMENT_REFERENCE_USED');
    });

    it('uses the payment time staff set in settings', async () => {
      await ctx.db.insert(storeSettings).values({
        storeName: 'Gibe-market',
        supportEmail: 'support@gibe.et',
        supportPhone: '+251911000000',
        pickupNote: 'Pickup desk',
        smsProvider: 'log',
        orderSms: 'Order {order}',
        paymentSms: 'Paid {order}',
        dispatchSms: 'Dispatch {order}',
      });
      const admin = await staff();
      const patch = (reservationMinutes: number) =>
        ctx.http
          .patch('/admin/settings')
          .set('Origin', ORIGIN)
          .set('Cookie', admin)
          .send({ reservationMinutes });
      expect((await patch(5)).status).toBe(400);
      expect((await patch(60)).status).toBe(200);
      const placed = await place(
        await shopper(await addProduct()),
        await addZone(),
        { paymentTiming: 'pre' },
      );
      expect(placed.body.paymentSecondsLeft).toBeLessThanOrEqual(3600);
    });
  });

  describe('time per category', () => {
    async function addCategory(
      paymentMinutes: number | null,
      parentId: string | null = null,
    ): Promise<string> {
      const slug = `cat-${randomUUID().slice(0, 8)}`;
      const [row] = await ctx.db
        .insert(categories)
        .values({ name: slug, slug, parentId, paymentMinutes })
        .returning();
      return row!.id;
    }

    async function secondsFor(...categoryIds: (string | null)[]) {
      const productIds: string[] = [];
      for (const categoryId of categoryIds) {
        productIds.push(await addProduct({ categoryId }));
      }
      const cookie = await shopper(...productIds);
      const cart = await ctx.http.get('/cart').set('Cookie', cookie);
      const placed = await place(cookie, await addZone(), {
        paymentTiming: 'pre',
      });
      expect(placed.status, JSON.stringify(placed.body)).toBe(201);
      // Checkout promised the same time as the order got.
      expect(Math.ceil(placed.body.paymentSecondsLeft / 60)).toBe(
        cart.body.paymentMinutes,
      );
      return cart.body.paymentMinutes as number;
    }

    it('uses the subcategory, then its parent, then the store', async () => {
      const laptops = await addCategory(120);
      expect(await secondsFor(laptops)).toBe(120);
      expect(await secondsFor(await addCategory(null, laptops))).toBe(120);
      expect(await secondsFor(await addCategory(600, laptops))).toBe(600);
      expect(await secondsFor(await addCategory(null))).toBe(360);
      expect(await secondsFor(null)).toBe(360);
    });

    it('gives a mixed order the shortest time', async () => {
      const short = await addCategory(60);
      const long = await addCategory(1440);
      expect(await secondsFor(long, short)).toBe(60);
      expect(await secondsFor(long, null)).toBe(360);
    });

    it('is set by staff and does not change orders already placed', async () => {
      const id = await addCategory(120);
      const productId = await addProduct({ categoryId: id });
      const cookie = await shopper(productId);
      const placed = await place(cookie, await addZone(), {
        paymentTiming: 'pre',
      });
      const admin = await staff();
      const patch = (paymentMinutes: number | null) =>
        ctx.http
          .patch(`/admin/categories/${id}`)
          .set('Origin', ORIGIN)
          .set('Cookie', admin)
          .send({ paymentMinutes });
      expect((await patch(5)).status).toBe(400);
      const saved = await patch(30);
      expect(saved.status, JSON.stringify(saved.body)).toBe(200);
      expect(saved.body.category.paymentMinutes).toBe(30);
      expect((await patch(null)).body.category.paymentMinutes).toBeNull();

      const row = await order(placed.body.orderNumber);
      expect(row.paymentMinutes).toBe(120);
      expect(row.reservationExpiresAt?.toISOString()).toBe(
        placed.body.paymentDueAt,
      );
    });
  });

  describe('pay on delivery', () => {
    it('holds the units until staff confirm', async () => {
      const productId = await addProduct();
      const cookie = await shopper(productId);
      const placed = await place(cookie, await addZone(), {
        paymentTiming: 'post',
      });
      expect(placed.status, JSON.stringify(placed.body)).toBe(201);
      expect(placed.body).toMatchObject({
        paymentMethod: 'COD',
        paymentStatus: 'pending',
        paymentTiming: 'post',
        paymentDueAt: null,
      });
      expect(await stock(productId)).toEqual({ stock: 2, reserved: 1 });
      const [hold] = await ctx.db.select().from(stockReservations);
      expect(hold?.expiresAt?.getTime()).toBeGreaterThan(
        Date.now() + (SIX_HOURS - 60) * 1000,
      );
      await expireDue();

      const { orderNumber } = placed.body;
      expect((await pay(cookie, orderNumber, 'CHAPA')).status).toBe(409);
      await ctx.http
        .get('/orders/lookup')
        .set('Cookie', cookie)
        .query({ orderNumber, phone: '0911234567' })
        .expect(200);

      const admin = await staff();
      const confirmed = await post(
        admin,
        `/admin/orders/${orderNumber}/confirm`,
      );
      expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(201);
      expect(confirmed.body).toMatchObject({
        stage: 'confirmed',
        paymentStatus: 'pending',
        paymentState: 'on_delivery',
      });
      expect(await stock(productId)).toEqual({ stock: 1, reserved: 0 });
    });

    it('is cancelled when staff do not confirm it in time', async () => {
      const productId = await addProduct();
      const cookie = await shopper(productId);
      const placed = await place(cookie, await addZone(), {
        paymentTiming: 'post',
      });
      const { orderNumber } = placed.body;
      const admin = await staff();
      const seen = await ctx.http
        .get(`/admin/orders/${orderNumber}`)
        .set('Cookie', admin)
        .expect(200);
      expect((seen.body.order ?? seen.body).confirmSecondsLeft).toBeGreaterThan(
        SIX_HOURS - 60,
      );

      await runOutOfTime(orderNumber);
      await expireDue();
      expect(await stock(productId)).toEqual({ stock: 2, reserved: 0 });
      expect(await order(orderNumber)).toMatchObject({
        stage: 'cancelled',
        cancelReason: 'Not confirmed in time',
      });
      await post(admin, `/admin/orders/${orderNumber}/confirm`).expect(409);
    });

    it('is safe from the deadline once staff confirmed it', async () => {
      const productId = await addProduct();
      const placed = await place(await shopper(productId), await addZone(), {
        paymentTiming: 'post',
      });
      const { orderNumber } = placed.body;
      await post(await staff(), `/admin/orders/${orderNumber}/confirm`).expect(
        201,
      );
      await runOutOfTime(orderNumber);
      await expireDue();
      expect((await order(orderNumber)).stage).toBe('confirmed');
    });

    async function dispatched(productId: string) {
      const cookie = await shopper(productId);
      const placed = await place(cookie, await addZone(), {
        paymentTiming: 'post',
      });
      const { orderNumber } = placed.body as { orderNumber: string };
      const admin = await staff();
      await post(admin, `/admin/orders/${orderNumber}/confirm`).expect(201);
      await post(admin, '/admin/orders/pack', {
        orderNumbers: [orderNumber],
      }).expect(201);
      const asked = await post(admin, '/admin/delivery-requests', {
        orderNumbers: [orderNumber],
        driverId: await createDriver(ctx.db),
        deliveryDate: addisToday(),
      }).expect(201);
      await post(
        admin,
        `/admin/delivery-requests/${asked.body.id}/confirm`,
      ).expect(200);
      await post(admin, '/admin/orders/hand-over', {
        orderNumbers: [orderNumber],
      }).expect(201);
      return { orderNumber, admin };
    }

    it('is paid when the cash is collected at handover', async () => {
      const productId = await addProduct();
      const { orderNumber, admin } = await dispatched(productId);
      const delivered = await post(
        admin,
        `/admin/orders/${orderNumber}/deliver`,
        { cashCollected: true },
      ).expect(201);
      expect(delivered.body).toMatchObject({
        stage: 'delivered',
        paymentStatus: 'success',
      });
      expect(await stock(productId)).toEqual({ stock: 1, reserved: 0 });
      await post(admin, `/admin/orders/${orderNumber}/collect`).expect(409);
    });

    it('stays unpaid until cash is recorded later', async () => {
      const { orderNumber, admin } = await dispatched(await addProduct());
      const delivered = await post(
        admin,
        `/admin/orders/${orderNumber}/deliver`,
        { cashCollected: false },
      ).expect(201);
      expect(delivered.body.paymentStatus).toBe('pending');
      const collected = await post(
        admin,
        `/admin/orders/${orderNumber}/collect`,
      ).expect(201);
      expect(collected.body.paymentStatus).toBe('success');
      expect(collected.body.cashCollectedAt).toBeTruthy();
    });

    it('returns the units when staff cancel before or after confirming', async () => {
      const productId = await addProduct();
      const zone = await addZone();
      const admin = await staff();
      for (const confirmFirst of [false, true]) {
        const placed = await place(await shopper(productId), zone, {
          paymentTiming: 'post',
        });
        const path = `/admin/orders/${placed.body.orderNumber}`;
        if (confirmFirst) await post(admin, `${path}/confirm`).expect(201);
        const cancelled = await post(admin, `${path}/cancel`, {
          reason: 'Customer changed their mind',
        }).expect(201);
        expect(cancelled.body).toMatchObject({
          stage: 'cancelled',
          paymentStatus: 'failed',
          paymentState: 'closed',
          refund: null,
        });
        expect(await stock(productId)).toEqual({ stock: 2, reserved: 0 });
      }
      expect(await ctx.db.select().from(refunds)).toHaveLength(0);
    });

    it('is refused for a prepay-only product, area, or wrong method', async () => {
      const normal = await addProduct();
      const prepay = await addProduct({ name: 'Custom PC', prepayOnly: true });
      const zone = await addZone();
      const cookie = await shopper(normal, prepay);

      const cart = await ctx.http.get('/cart').set('Cookie', cookie);
      expect(
        cart.body.items.map((item: { prepayOnly: boolean }) => item.prepayOnly),
      ).toEqual(expect.arrayContaining([true, false]));

      for (const extras of [
        { paymentTiming: 'post' },
        { paymentMethod: 'COD' },
      ]) {
        const refused = await place(cookie, zone, extras);
        expect(refused.status).toBe(409);
        expect(refused.body.error.code).toBe('PREPAYMENT_REQUIRED');
        expect(refused.body.error.message).toContain('Custom PC');
      }
      const area = await place(cookie, await addZone(false), {
        paymentTiming: 'post',
      });
      expect(area.status).toBe(400);
      const method = await place(cookie, zone, {
        paymentTiming: 'post',
        paymentMethod: 'CHAPA',
      });
      expect(method.status).toBe(400);
      expect(await ctx.db.select().from(orders)).toHaveLength(0);
      expect(await stock(normal)).toEqual({ stock: 2, reserved: 0 });

      const paidFirst = await place(cookie, zone, { paymentTiming: 'pre' });
      expect(paidFirst.status).toBe(201);
    });
  });
});
