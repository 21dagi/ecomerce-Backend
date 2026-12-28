import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  categories,
  customers,
  deliveryZones,
  orders,
  productVariants,
  products,
  stockReservations,
  storeSettings,
} from '../../src/database/schema/index.js';
import { PaymentSessionService } from '../../src/modules/payments/payment-session.service.js';
import { StockHoldService } from '../../src/modules/stock-holds/stock-hold.service.js';
import { createTestApp, type TestAppContext } from './create-test-app.js';
import {
  createStaffUser,
  extractCookies,
  firstCookiePair,
  seedAccessControl,
} from './factories.js';

const ORIGIN = 'http://localhost:3001';
const FIFTEEN_MINUTES = 15 * 60;
const SIX_HOURS = 6 * 60 * 60;

describe('Stock holds (e2e)', () => {
  let ctx: TestAppContext;
  let holds: StockHoldService;

  beforeAll(async () => {
    ctx = await createTestApp();
    holds = ctx.app.get(StockHoldService);
  });

  beforeEach(async () => {
    await ctx.resetState();
    await seedAccessControl(ctx.db);
  });

  afterAll(async () => {
    await ctx.close();
  });

  async function addProduct(over: Partial<typeof products.$inferInsert> = {}) {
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
    return row!;
  }

  async function addZone() {
    const [row] = await ctx.db
      .insert(deliveryZones)
      .values({
        name: `Bole ${randomUUID().slice(0, 4)}`,
        region: 'Addis Ababa',
        feeEtb: '250.00',
        estimatedDays: 1,
        codAllowed: true,
      })
      .returning();
    return row!.id;
  }

  async function settings(
    over: Partial<typeof storeSettings.$inferInsert> = {},
  ) {
    await ctx.db.insert(storeSettings).values({
      storeName: 'Gibe',
      supportEmail: 'help@gibe.et',
      supportPhone: '0911000000',
      pickupNote: 'Bole',
      smsProvider: 'AfroMessage',
      orderSms: 'x',
      paymentSms: 'x',
      dispatchSms: 'x',
      ...over,
    });
  }

  /** A signed-in customer with their own requests. */
  async function shopper() {
    const email = `shopper.${randomUUID()}@gibe.et`;
    const registered = await ctx.http
      .post('/auth/register')
      .set('Origin', ORIGIN)
      .set('X-Forwarded-For', `10.0.0.${Math.floor(Math.random() * 250)}`)
      .send({
        fullName: 'Hana Tesfaye',
        email,
        password: 'super-secure-password',
      });
    expect(registered.status).toBe(201);
    // Registration allows five a minute from one address.
    await ctx.redis.flushdb();
    const [row] = await ctx.db
      .select({ id: customers.id })
      .from(customers)
      .where(eq(customers.email, email));
    const [fresh] = [registered];
    let cookie = Object.values(extractCookies(fresh.headers['set-cookie']))
      .map((item) => item.raw.split(';')[0])
      .join('; ');
    const login = await ctx.http
      .post('/auth/login')
      .set('Origin', ORIGIN)
      .send({ email, password: 'super-secure-password' });
    if (login.status === 200) {
      cookie = Object.values(extractCookies(login.headers['set-cookie']))
        .map((item) => item.raw.split(';')[0])
        .join('; ');
    }
    const send = (method: 'post' | 'patch' | 'delete', path: string) =>
      ctx.http[method](path).set('Origin', ORIGIN).set('Cookie', cookie);
    return {
      id: row!.id,
      add: async (productId: string, quantity = 1, variantId?: string) => {
        const response = await send('post', '/cart/items').send({
          productId,
          quantity,
          variantId,
        });
        return response;
      },
      cart: async () =>
        (await ctx.http.get('/cart').set('Cookie', cookie)).body,
      patch: (lineId: string, quantity: number) =>
        send('patch', `/cart/items/${lineId}`).send({ quantity }),
      remove: (lineId: string) => send('delete', `/cart/items/${lineId}`),
      hold: (body: object = {}) => send('post', '/checkout/hold').send(body),
      current: async () =>
        (await ctx.http.get('/checkout/hold').set('Cookie', cookie)).body.hold,
      release: () => send('delete', '/checkout/hold'),
      cancel: (orderNumber: string) =>
        send('post', `/me/orders/${orderNumber}/cancel`),
      place: (zoneId: string, timing = 'pre') =>
        send('post', '/checkout').set('Idempotency-Key', randomUUID()).send({
          name: 'Hana Tesfaye',
          phone: '0911234567',
          zoneId,
          address: 'Bole Atlas',
          paymentTiming: timing,
        }),
    };
  }

  async function staffCookie() {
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

  /** What any visitor sees in the shop, through the cache. */
  async function shown(slug: string): Promise<number> {
    const response = await ctx.http.get(`/products/${slug}`).expect(200);
    return (response.body.product ?? response.body).stockQty;
  }

  /** Cache clearing runs just after the answer. */
  async function shows(slug: string, quantity: number) {
    await expect.poll(() => shown(slug), { timeout: 3000 }).toBe(quantity);
  }

  const endTime = (customerId: string) =>
    ctx.db
      .update(stockReservations)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(stockReservations.customerId, customerId));

  describe('the two laptops', () => {
    it('shows 2, then 1 after a click on buy, then 2 again after fifteen minutes', async () => {
      const laptop = await addProduct({ stockQty: 2 });
      const buyer = await shopper();
      await buyer.add(laptop.id);
      await shows(laptop.slug, 2);

      const response = await buyer.hold().expect(200);
      expect(response.body.hold.items).toMatchObject([
        { productId: laptop.id, quantity: 1, name: 'Latitude 5440' },
      ]);
      expect(response.body.hold.secondsLeft).toBeGreaterThan(
        FIFTEEN_MINUTES - 10,
      );
      expect(response.body.hold.secondsLeft).toBeLessThanOrEqual(
        FIFTEEN_MINUTES,
      );
      await shows(laptop.slug, 1);

      await endTime(buyer.id);
      expect(await holds.sweepExpired()).toBe(1);
      await shows(laptop.slug, 2);
      expect(await buyer.current()).toBeNull();
      expect(await stock(laptop.id)).toEqual({ stock: 2, reserved: 0 });
    });

    it('does not hold anything for a cart alone', async () => {
      const laptop = await addProduct();
      await (await shopper()).add(laptop.id);
      expect(await stock(laptop.id)).toEqual({ stock: 2, reserved: 0 });
    });
  });

  describe('several buyers', () => {
    it('gives the last unit to exactly one of many clicks at once', async () => {
      const laptop = await addProduct({ stockQty: 1 });
      const buyers = [];
      for (let i = 0; i < 5; i++) {
        const buyer = await shopper();
        await buyer.add(laptop.id);
        buyers.push(buyer);
      }
      const answers = await Promise.all(buyers.map((buyer) => buyer.hold()));
      expect(answers.map((answer) => answer.status).sort()).toEqual([
        200, 409, 409, 409, 409,
      ]);
      const refused = answers.find((answer) => answer.status === 409)!;
      expect(refused.body.error).toMatchObject({
        code: 'STOCK_UNAVAILABLE',
        details: {
          items: [
            {
              productId: laptop.id,
              availableQty: 0,
              heldByOthers: true,
              gone: false,
            },
          ],
        },
      });
      expect(
        Date.parse(refused.body.error.details.items[0].mayReturnAt),
      ).toBeGreaterThan(Date.now());
      expect(await stock(laptop.id)).toEqual({ stock: 1, reserved: 1 });
    });

    it('never deadlocks or oversells with crossing carts', async () => {
      const first = await addProduct({ stockQty: 3 });
      const second = await addProduct({ stockQty: 3 });
      const buyers = [];
      for (let i = 0; i < 6; i++) {
        const buyer = await shopper();
        const pair = i % 2 ? [first, second] : [second, first];
        for (const item of pair) await buyer.add(item.id);
        buyers.push(buyer);
      }
      const answers = await Promise.all(buyers.map((buyer) => buyer.hold()));
      expect(answers.filter((a) => a.status === 200)).toHaveLength(3);
      expect(answers.filter((a) => a.status === 409)).toHaveLength(3);
      expect(await stock(first.id)).toEqual({ stock: 3, reserved: 3 });
      expect(await stock(second.id)).toEqual({ stock: 3, reserved: 3 });
    });

    it('frees an ended hold for the next buyer without waiting for the worker', async () => {
      const laptop = await addProduct({ stockQty: 1 });
      const [slow, quick] = [await shopper(), await shopper()];
      await slow.add(laptop.id);
      await quick.add(laptop.id);
      await slow.hold().expect(200);
      await quick.hold().expect(409);
      await endTime(slow.id);
      await quick.hold().expect(200);
      expect(await stock(laptop.id)).toEqual({ stock: 1, reserved: 1 });
      const zone = await addZone();
      const late = await slow.place(zone);
      expect(late.status).toBe(409);
      expect(late.body.error.code).toBe('STOCK_UNAVAILABLE');
    });

    it('holds all of a cart or nothing, and can continue with the rest', async () => {
      const scarce = await addProduct({ stockQty: 3, name: 'Router' });
      const plenty = await addProduct({ stockQty: 9 });
      const [one, two] = [await shopper(), await shopper()];
      await two.add(scarce.id, 3);
      await two.add(plenty.id, 1);
      await one.add(scarce.id, 2);
      await one.hold().expect(200);

      const refused = await two.hold().expect(409);
      expect(refused.body.error.details.items).toMatchObject([
        { name: 'Router', requestedQty: 3, availableQty: 1 },
      ]);
      expect((await stock(plenty.id)).reserved).toBe(0);

      const accepted = await two.hold({ acceptAvailable: true }).expect(200);
      expect(accepted.body.hold.items).toHaveLength(2);
      expect(await stock(scarce.id)).toEqual({ stock: 3, reserved: 3 });
      const cart = await two.cart();
      expect(
        cart.items.find(
          (item: { productId: string }) => item.productId === scarce.id,
        ).quantity,
      ).toBe(1);
    });

    it('lists a sold-out cart item apart instead of hiding it', async () => {
      const laptop = await addProduct({ stockQty: 1 });
      const [one, two] = [await shopper(), await shopper()];
      await one.add(laptop.id);
      await two.add(laptop.id);
      await one.hold().expect(200);
      expect(await two.cart()).toMatchObject({
        items: [],
        subtotalEtb: '0.00',
        unavailable: [{ productId: laptop.id, quantity: 1, gone: false }],
      });
      expect((await one.cart()).items).toMatchObject([
        { productId: laptop.id, availableQty: 1 },
      ]);
    });
  });

  describe('one buyer', () => {
    it('keeps one hold and one clock over reloads and two tabs', async () => {
      const laptop = await addProduct();
      const mouse = await addProduct();
      const buyer = await shopper();
      await buyer.add(laptop.id);
      const [a, b] = await Promise.all([buyer.hold(), buyer.hold()]);
      expect([a.status, b.status]).toEqual([200, 200]);
      const first = (await buyer.current()).expiresAt;
      await buyer.add(mouse.id);
      const again = await buyer.hold().expect(200);
      expect(again.body.hold.expiresAt).toBe(first);
      expect(again.body.hold.items).toHaveLength(2);
      expect((await stock(laptop.id)).reserved).toBe(1);
      expect((await stock(mouse.id)).reserved).toBe(1);
    });

    it('frees units as soon as the cart needs fewer', async () => {
      const laptop = await addProduct({ stockQty: 5 });
      const buyer = await shopper();
      await buyer.add(laptop.id, 4);
      await buyer.hold().expect(200);
      const [line] = (await buyer.cart()).items;
      expect(line.availableQty).toBe(5);
      await buyer.patch(line.id, 1).expect(200);
      expect((await stock(laptop.id)).reserved).toBe(1);
      await buyer.remove(line.id).expect(200);
      expect((await stock(laptop.id)).reserved).toBe(0);
      expect(await buyer.current()).toBeNull();
    });

    it('can let the units go', async () => {
      const laptop = await addProduct();
      const buyer = await shopper();
      await buyer.add(laptop.id);
      await buyer.hold().expect(200);
      await buyer.release().expect(200);
      expect((await stock(laptop.id)).reserved).toBe(0);
      expect((await buyer.cart()).items).toHaveLength(1);
    });

    it('holds a variant on the variant', async () => {
      const laptop = await addProduct({ stockQty: 0 });
      const [variant] = await ctx.db
        .insert(productVariants)
        .values({
          productId: laptop.id,
          name: '16 GB',
          sku: `V-${randomUUID().slice(0, 8)}`,
          stockQty: 1,
        })
        .returning();
      const buyer = await shopper();
      await buyer.add(laptop.id, 1, variant!.id);
      await buyer.hold().expect(200);
      const [row] = await ctx.db
        .select()
        .from(productVariants)
        .where(eq(productVariants.id, variant!.id));
      expect(row!.reservedQty).toBe(1);
      expect((await stock(laptop.id)).reserved).toBe(0);
      expect((await buyer.place(await addZone())).status).toBe(201);
    });

    it('uses fifteen minutes, or the time to pay when staff choose that', async () => {
      await settings({ checkoutHoldMinutes: null });
      const [category] = await ctx.db
        .insert(categories)
        .values({ name: 'Laptops', slug: 'laptops', paymentMinutes: 60 })
        .returning();
      const laptop = await addProduct({ categoryId: category!.id });
      const buyer = await shopper();
      await buyer.add(laptop.id);
      const byCategory = await buyer.hold().expect(200);
      expect(byCategory.body.hold.secondsLeft).toBeLessThanOrEqual(3600);
      expect(byCategory.body.hold.secondsLeft).toBeGreaterThan(3590);
      await buyer.release();
      await ctx.db
        .update(storeSettings)
        .set({ checkoutHoldMinutes: sql`default` });
      const short = await buyer.hold().expect(200);
      expect(short.body.hold.secondsLeft).toBeLessThanOrEqual(900);
    });
  });

  describe('from hold to order', () => {
    it('hands the units to the order without freeing them', async () => {
      const laptop = await addProduct({ stockQty: 1 });
      const buyer = await shopper();
      const zone = await addZone();
      await buyer.add(laptop.id);
      await buyer.hold().expect(200);
      const placed = await buyer.place(zone);
      expect(placed.status).toBe(201);
      expect(await stock(laptop.id)).toEqual({ stock: 1, reserved: 1 });
      const rows = await ctx.db.select().from(stockReservations);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.orderId).not.toBeNull();
      // Fifteen minutes for checkout, then the full time to pay.
      expect(placed.body.paymentSecondsLeft).toBeGreaterThan(SIX_HOURS - 10);
      expect(await buyer.current()).toBeNull();
      // The checkout sweep must not touch it any more.
      await holds.sweepExpired();
      expect((await stock(laptop.id)).reserved).toBe(1);
    });

    it('still confirms a moment after the end when nobody took the units', async () => {
      const laptop = await addProduct({ stockQty: 1 });
      const buyer = await shopper();
      const zone = await addZone();
      await buyer.add(laptop.id);
      await buyer.hold().expect(200);
      await endTime(buyer.id);
      expect((await buyer.place(zone)).status).toBe(201);
      expect(await stock(laptop.id)).toEqual({ stock: 1, reserved: 1 });
    });

    it('survives the end of the hold and the confirmation at the same time', async () => {
      const laptop = await addProduct({ stockQty: 1 });
      const buyer = await shopper();
      const zone = await addZone();
      await buyer.add(laptop.id);
      await buyer.hold().expect(200);
      await endTime(buyer.id);
      const [placed] = await Promise.all([
        buyer.place(zone),
        holds.sweepExpired(),
        holds.sweepExpired(),
      ]);
      expect(placed.status).toBe(201);
      expect(await stock(laptop.id)).toEqual({ stock: 1, reserved: 1 });
      expect(await holds.reconcile()).toBe(0);
    });

    it('shows the right stock after ordering, cancelling and expiry', async () => {
      const laptop = await addProduct({ stockQty: 2 });
      const buyer = await shopper();
      const zone = await addZone();
      await shows(laptop.slug, 2);
      await buyer.add(laptop.id);
      const placed = await buyer.place(zone);
      await shows(laptop.slug, 1);
      await buyer.cancel(placed.body.orderNumber).expect(200);
      await shows(laptop.slug, 2);
      await buyer.cancel(placed.body.orderNumber).expect(409);

      await buyer.add(laptop.id);
      const next = await buyer.place(zone);
      await shows(laptop.slug, 1);
      const past = new Date(Date.now() - 1000);
      await ctx.db
        .update(orders)
        .set({ reservationExpiresAt: past })
        .where(eq(orders.orderNumber, next.body.orderNumber));
      await endTime(buyer.id);
      await ctx.app.get(PaymentSessionService).expireDue();
      await shows(laptop.slug, 2);
      expect(await stock(laptop.id)).toEqual({ stock: 2, reserved: 0 });
    });

    it('does not let another customer cancel an order', async () => {
      const laptop = await addProduct();
      const [owner, other] = [await shopper(), await shopper()];
      await owner.add(laptop.id);
      const placed = await owner.place(await addZone());
      await other.cancel(placed.body.orderNumber).expect(404);
      expect((await stock(laptop.id)).reserved).toBe(1);
    });

    it('stops a customer who has too many unfinished orders', async () => {
      await settings({ maxUnpaidOrders: 2 });
      const laptop = await addProduct({ stockQty: 9 });
      const buyer = await shopper();
      const zone = await addZone();
      const numbers: string[] = [];
      for (let i = 0; i < 2; i++) {
        await buyer.add(laptop.id);
        numbers.push((await buyer.place(zone)).body.orderNumber);
      }
      await buyer.add(laptop.id);
      const refused = await buyer.hold().expect(409);
      expect(refused.body.error.code).toBe('UNPAID_ORDER_LIMIT');
      expect((await buyer.place(zone)).body.error.code).toBe(
        'UNPAID_ORDER_LIMIT',
      );
      await buyer.cancel(numbers[0]!).expect(200);
      await buyer.hold().expect(200);
    });

    it('tells the customer when their own order has the last unit', async () => {
      const laptop = await addProduct({ stockQty: 1 });
      const [buyer, other] = [await shopper(), await shopper()];
      await buyer.add(laptop.id);
      await other.add(laptop.id);
      const placed = await buyer.place(await addZone());
      const refused = await other.hold().expect(409);
      expect(refused.body.error.details.items[0].yourOrderNumber).toBeNull();
      // Put the line back directly: the shop would refuse to add it.
      await ctx.db
        .update(products)
        .set({ stockQty: 2 })
        .where(eq(products.id, laptop.id));
      await buyer.add(laptop.id);
      await ctx.db
        .update(products)
        .set({ stockQty: 1 })
        .where(eq(products.id, laptop.id));
      const own = await buyer.hold().expect(409);
      expect(own.body.error.details.items[0]).toMatchObject({
        yourOrderNumber: placed.body.orderNumber,
        heldByOthers: false,
      });
    });
  });

  describe('staff', () => {
    it('see who holds what and can free a checkout hold', async () => {
      const laptop = await addProduct();
      const buyer = await shopper();
      await buyer.add(laptop.id);
      await buyer.hold().expect(200);
      const cookie = await staffCookie();
      const list = await ctx.http
        .get('/admin/inventory/holds')
        .set('Cookie', cookie)
        .expect(200);
      expect(list.body.items).toMatchObject([
        {
          stage: 'checkout',
          customerId: buyer.id,
          customerName: 'Hana Tesfaye',
          productId: laptop.id,
          quantity: 1,
        },
      ]);
      const freed = await ctx.http
        .delete(`/admin/inventory/holds/${buyer.id}`)
        .set('Origin', ORIGIN)
        .set('Cookie', cookie)
        .expect(200);
      expect(freed.body).toEqual({ units: 1 });
      expect((await stock(laptop.id)).reserved).toBe(0);
    });

    it('free the units of a customer they block', async () => {
      const laptop = await addProduct();
      const buyer = await shopper();
      await buyer.add(laptop.id);
      await buyer.hold().expect(200);
      await ctx.http
        .patch(`/admin/customers/${buyer.id}`)
        .set('Origin', ORIGIN)
        .set('Cookie', await staffCookie())
        .send({ blocked: true })
        .expect(200);
      expect((await stock(laptop.id)).reserved).toBe(0);
      expect((await buyer.hold()).body.error.code).toBe('CUSTOMER_BLOCKED');
    });

    it('is refused without a session', async () => {
      await ctx.http.get('/admin/inventory/holds').expect(401);
      await ctx.http.get('/checkout/hold').expect(401);
    });
  });

  it('repairs a reserved counter that does not match the holds', async () => {
    const laptop = await addProduct({ stockQty: 3 });
    const buyer = await shopper();
    await buyer.add(laptop.id);
    await buyer.hold().expect(200);
    await ctx.db
      .update(products)
      .set({ reservedQty: 3 })
      .where(eq(products.id, laptop.id));
    expect(await holds.reconcile()).toBe(1);
    expect((await stock(laptop.id)).reserved).toBe(1);
    expect(await holds.reconcile()).toBe(0);
  });
});
