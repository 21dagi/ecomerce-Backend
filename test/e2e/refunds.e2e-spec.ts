import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  auditLogs,
  mediaFiles,
  notifications,
  orderItems,
  orders,
  outboxEvents,
  payments,
  products,
  refunds,
  stockMovements,
  storeSettings,
} from '../../src/database/schema/index.js';
import { createTestApp, type TestAppContext } from './create-test-app.js';
import {
  addPlace,
  createStaffUser,
  extractCookies,
  firstCookiePair,
  seedAccessControl,
} from './factories.js';

const ORIGIN = 'http://localhost:3001';
const DAY = 24 * 60 * 60_000;
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const ACCOUNT = '1000123456789';

describe('Refunds asked by buyers (e2e)', () => {
  let ctx: TestAppContext;
  let buyer: string;
  let admin: string;
  let mouse: string;
  let cable: string;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  beforeEach(async () => {
    await ctx.resetState();
    await seedAccessControl(ctx.db);
    await ctx.db.insert(storeSettings).values({
      storeName: 'Gibe-market',
      supportEmail: 'support@gibe.et',
      supportPhone: '+251911000000',
      storeAddress: 'Bole',
      pickupNote: 'Bole desk',
      smsProvider: 'log',
      orderSms: 'x',
      paymentSms: 'x',
      dispatchSms: 'x',
      driverSms: '{link}',
      refundDays: 5,
    });
    mouse = await addProduct('mouse', { refundable: true });
    cable = await addProduct('cable');
    buyer = await shopper();
    admin = await staff('SUPER_ADMIN');
  });

  afterAll(async () => {
    await ctx.close();
  });

  const post = (path: string, cookie: string, body: object = {}) =>
    ctx.http.post(path).set('Origin', ORIGIN).set('Cookie', cookie).send(body);
  const get = async (path: string, cookie: string) =>
    (await ctx.http.get(path).set('Cookie', cookie).expect(200)).body;

  async function addProduct(
    slug: string,
    over: Partial<typeof products.$inferInsert> = {},
  ) {
    const [row] = await ctx.db
      .insert(products)
      .values({
        slug,
        sku: slug.toUpperCase(),
        name: slug,
        status: 'active',
        priceEtb: '1000.00',
        stockQty: 50,
        ...over,
      })
      .returning();
    return row!.id;
  }

  async function shopper() {
    const res = await post('/auth/register', '', {
      fullName: 'Hana Tesfaye',
      email: `buyer.${randomUUID()}@gibe.et`,
      password: 'super-secure-password',
    }).expect(201);
    return Object.values(extractCookies(res.headers['set-cookie']))
      .map((item) => item.raw.split(';')[0])
      .join('; ');
  }

  async function staff(role: 'SUPER_ADMIN' | 'DISPATCH') {
    const login = {
      email: `${role.toLowerCase()}@gibe.et`,
      password: 'staff-password-1234',
    };
    await createStaffUser(ctx.db, ctx.env, { ...login, role });
    const res = await post('/admin/auth/login', '', login).expect(200);
    return firstCookiePair(res.headers['set-cookie']);
  }

  /** Two mice and a cable, placed through checkout, then paid and delivered. */
  async function deliveredOrder(discountEtb = '0.00') {
    await post('/cart/items', buyer, { productId: mouse, quantity: 2 }).expect(
      201,
    );
    await post('/cart/items', buyer, { productId: cable, quantity: 1 }).expect(
      201,
    );
    const placed = await post('/checkout', buyer, {
      name: 'Hana Tesfaye',
      phone: '0911234567',
      address: 'Sunshine building',
      paymentTiming: 'pre',
      placeId: await addPlace(ctx.db),
    }).set('Idempotency-Key', randomUUID());
    expect(placed.status).toBe(201);
    const orderNumber = placed.body.orderNumber as string;
    const [order] = await ctx.db
      .select()
      .from(orders)
      .where(eq(orders.orderNumber, orderNumber));
    const totalEtb = (Number(order!.totalEtb) - Number(discountEtb)).toFixed(2);
    await ctx.db
      .update(orders)
      .set({
        stage: 'delivered',
        paymentStatus: 'success',
        deliveredAt: new Date(),
        discountEtb,
        totalEtb,
      })
      .where(eq(orders.id, order!.id));
    await ctx.db
      .update(payments)
      .set({ status: 'success', amountEtb: totalEtb })
      .where(eq(payments.orderId, order!.id));
    await ctx.db
      .update(orderItems)
      .set({ stockTaken: 1 })
      .where(eq(orderItems.productId, mouse));
    const seen = await get(`/me/orders/${orderNumber}`, buyer);
    const item = (productId: string) =>
      seen.items.find(
        (row: { productId: string }) => row.productId === productId,
      );
    return {
      orderNumber,
      id: order!.id,
      mouse: item(mouse),
      cable: item(cable),
    };
  }

  const ask = (
    orderNumber: string,
    orderItemId: string,
    extra: object = {},
    cookie = buyer,
  ) =>
    post(`/me/orders/${orderNumber}/refunds`, cookie, {
      items: [{ orderItemId, quantity: 1 }],
      reason: 'Damaged',
      details: 'The wheel does not turn.',
      bankCode: 'cbe',
      bankName: 'Commercial Bank of Ethiopia',
      accountName: 'Hana Tesfaye',
      accountNumber: '1000 1234 56789',
      ...extra,
    });

  it('goes from the request to the money, and puts stock back', async () => {
    const order = await deliveredOrder('300.00');
    expect(order.mouse.refund.quantity).toBe(2);
    expect(order.cable.refund).toBeNull();
    expect(await get(`/me/products/${mouse}/refund`, buyer)).toEqual({
      orderNumber: order.orderNumber,
    });
    expect(await get(`/me/products/${cable}/refund`, buyer)).toEqual({
      orderNumber: null,
    });

    expect((await ask(order.orderNumber, order.cable.id)).status).toBe(409);
    expect(
      (
        await ask(order.orderNumber, order.mouse.id, {
          items: [{ orderItemId: order.mouse.id, quantity: 3 }],
        })
      ).status,
    ).toBe(409);
    const stranger = await shopper();
    expect(
      (await ask(order.orderNumber, order.mouse.id, {}, stranger)).status,
    ).toBe(404);
    expect(
      (await ask(order.orderNumber, order.mouse.id, { details: '' })).status,
    ).toBe(400);

    // 300 off 3000 is 10%. An amount from the browser is ignored.
    const sent = await ask(order.orderNumber, order.mouse.id, {
      amountEtb: '9999.00',
    });
    expect(sent.status).toBe(201);
    expect(sent.body.amountEtb).toBe('900.00');
    expect((await ask(order.orderNumber, order.mouse.id)).status).toBe(409);

    const [listed] = (await get('/admin/refunds', admin)).items;
    expect(listed).toMatchObject({
      queue: 'new',
      orderNumber: order.orderNumber,
      reason: 'Damaged',
      byCustomer: true,
      canRestock: true,
      items: [{ productName: 'mouse', quantity: 1, amountEtb: '900.00' }],
      bank: { code: 'cbe', accountNumber: ACCOUNT },
    });
    const dispatch = await staff('DISPATCH');
    const [masked] = (await get('/admin/refunds', dispatch)).items;
    expect(masked.bank.accountNumber).toBe('•••• 6789');
    expect(
      (await post(`/admin/refunds/${listed.id}/accept`, dispatch)).status,
    ).toBe(403);

    const pay = () =>
      post(`/admin/refunds/${listed.id}/complete`, admin, {
        chapaRefundId: 'FT123',
        restock: true,
      });
    expect((await pay()).status).toBe(409);
    await post(`/admin/refunds/${listed.id}/accept`, admin).expect(200);
    expect(
      (await post(`/admin/refunds/${listed.id}/accept`, admin)).status,
    ).toBe(409);
    expect((await get('/admin/refunds', admin)).items[0].queue).toBe('to_pay');
    await pay().expect(201);
    expect((await pay()).status).toBe(409);

    const moved = await ctx.db
      .select()
      .from(stockMovements)
      .where(eq(stockMovements.reason, 'Returned'));
    expect(moved).toMatchObject([{ productId: mouse, delta: 1 }]);

    // The other mouse can still be sent back.
    const after = await get(`/me/orders/${order.orderNumber}`, buyer);
    expect(after.refunds).toMatchObject([
      { status: 'refunded', amountEtb: 900 },
    ]);
    expect(JSON.stringify(after)).not.toContain(ACCOUNT);
    expect(
      after.items.find((row: { id: string }) => row.id === order.mouse.id)
        .refund.quantity,
    ).toBe(1);
    await ask(order.orderNumber, order.mouse.id).expect(201);

    // The account number is nowhere but in the refund.
    const written = JSON.stringify([
      await ctx.db.select().from(auditLogs),
      await ctx.db.select().from(outboxEvents),
      await ctx.db.select().from(notifications),
    ]);
    expect(written).not.toContain(ACCOUNT);
    expect(written).toContain('refund.requested');
  });

  it('shows why it was rejected and allows one more request', async () => {
    const order = await deliveredOrder();
    const reject = async () => {
      const row = (await get('/admin/refunds', admin)).items.find(
        (item: { queue: string }) => item.queue === 'new',
      );
      await post(`/admin/refunds/${row.id}/reject`, admin, {
        reason: 'The seal is broken',
      }).expect(200);
    };
    await ask(order.orderNumber, order.mouse.id).expect(201);
    await reject();
    const seen = await get(`/me/orders/${order.orderNumber}`, buyer);
    expect(seen.refund).toBeNull();
    expect(seen.refunds[0]).toMatchObject({
      status: 'rejected',
      rejectionReason: 'The seal is broken',
    });
    await ask(order.orderNumber, order.mouse.id).expect(201);
    await reject();
    expect((await ask(order.orderNumber, order.mouse.id)).status).toBe(409);
  });

  it('keeps the days from the order and stops when they are over', async () => {
    const order = await deliveredOrder();
    await ctx.db.update(products).set({ refundable: false });
    await ctx.db.update(storeSettings).set({ refundDays: 1 });
    const delivered = (days: number) =>
      ctx.db
        .update(orders)
        .set({ deliveredAt: new Date(Date.now() - days * DAY) })
        .where(eq(orders.id, order.id));
    await delivered(4.9);
    expect((await get(`/me/products/${mouse}/refund`, buyer)).orderNumber).toBe(
      order.orderNumber,
    );
    await delivered(5.1);
    expect(
      (await get(`/me/products/${mouse}/refund`, buyer)).orderNumber,
    ).toBeNull();
    expect((await ask(order.orderNumber, order.mouse.id)).status).toBe(409);
  });

  it('takes two requests at the same moment only once', async () => {
    const order = await deliveredOrder();
    const both = await Promise.all([
      ask(order.orderNumber, order.mouse.id),
      ask(order.orderNumber, order.mouse.id),
    ]);
    expect(both.map((res) => res.status).sort()).toEqual([201, 409]);
    expect(await ctx.db.select().from(refunds)).toHaveLength(1);
  });

  it('keeps photos private and tied to the buyer', async () => {
    const order = await deliveredOrder();
    const upload = async (cookie: string) => {
      const started = await post('/me/refunds/photos', cookie, {
        mimeType: 'image/png',
        byteSize: PNG.length,
      }).expect(201);
      await fetch(started.body.uploadUrl, {
        method: 'PUT',
        headers: started.body.headers,
        body: new Uint8Array(PNG),
      });
      return started.body.id as string;
    };
    const theirs = await upload(await shopper());
    expect(
      (await ask(order.orderNumber, order.mouse.id, { photoIds: [theirs] }))
        .status,
    ).toBe(404);
    const photo = await upload(buyer);
    await ask(order.orderNumber, order.mouse.id, { photoIds: [photo] }).expect(
      201,
    );
    const [row] = (await get('/admin/refunds', admin)).items;
    expect(row.photos).toBe(1);
    const links = (await get(`/admin/refunds/${row.id}/photos`, admin)).items;
    expect((await fetch(links[0].url)).status).toBe(200);
    const [file] = await ctx.db
      .select()
      .from(mediaFiles)
      .where(eq(mediaFiles.id, photo));
    expect(file!.url).toBe('');
  });
});
