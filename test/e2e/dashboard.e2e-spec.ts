import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  categories,
  customers,
  deliveryZones,
  orderItems,
  orders,
  payments,
  products,
} from '../../src/database/schema/index.js';
import { createTestApp, type TestAppContext } from './create-test-app.js';
import {
  createStaffUser,
  firstCookiePair,
  seedAccessControl,
} from './factories.js';

const ORIGIN = 'http://localhost:3001';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

type Order = typeof orders.$inferInsert;

describe('Admin dashboard (e2e)', () => {
  let ctx: TestAppContext;
  let zoneId: string;
  let serial = 0;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  beforeEach(async () => {
    await ctx.resetState();
    await seedAccessControl(ctx.db);
    const [zone] = await ctx.db
      .insert(deliveryZones)
      .values({ name: 'Bole', region: 'Addis Ababa', feeEtb: '0.00' })
      .returning();
    zoneId = zone!.id;
  });

  afterAll(async () => {
    await ctx.close();
  });

  async function staff(
    role: 'SUPER_ADMIN' | 'CATALOG' = 'SUPER_ADMIN',
  ): Promise<string> {
    const email = `${role.toLowerCase()}@gibe.et`;
    const password = 'admin-password-1234';
    await createStaffUser(ctx.db, ctx.env, { email, password, role });
    const login = await ctx.http
      .post('/admin/auth/login')
      .set('Origin', ORIGIN)
      .send({ email, password })
      .expect(200);
    return firstCookiePair(login.headers['set-cookie']);
  }

  const load = (cookie: string, range = '30d') =>
    ctx.http.get(`/admin/dashboard?range=${range}`).set('Cookie', cookie);

  async function addProduct(over: Partial<typeof products.$inferInsert> = {}) {
    const sku = `SKU-${randomUUID().slice(0, 8)}`;
    const [row] = await ctx.db
      .insert(products)
      .values({
        name: 'Latitude 5440',
        slug: sku.toLowerCase(),
        sku,
        status: 'active',
        priceEtb: '1000.00',
        stockQty: 50,
        lowStockAt: 3,
        ...over,
      })
      .returning();
    return row!;
  }

  async function addOrder(
    ago: number,
    product: typeof products.$inferSelect,
    quantity: number,
    over: Partial<Order> = {},
    payment: Partial<typeof payments.$inferInsert> = {},
  ) {
    serial += 1;
    const line = (Number(product.priceEtb) * quantity).toFixed(2);
    const [order] = await ctx.db
      .insert(orders)
      .values({
        orderNumber: `GIBE-T-${serial}`,
        customerName: 'Hana Tesfaye',
        phone: '+251911234567',
        zoneId,
        deliveryZoneName: 'Bole',
        deliveryRegion: 'Addis Ababa',
        deliveryAddress: 'Atlas',
        fulfillmentType: 'Delivery',
        subtotalEtb: line,
        totalEtb: line,
        paymentMethod: 'COD',
        paymentStatus: 'success',
        placedAt: new Date(Date.now() - ago),
        ...over,
      })
      .returning();
    await ctx.db.insert(orderItems).values({
      orderId: order!.id,
      productId: product.id,
      productName: product.name,
      sku: product.sku,
      quantity,
      unitPriceEtb: product.priceEtb,
      lineTotalEtb: line,
    });
    if ((over.paymentStatus ?? 'success') === 'success') {
      await ctx.db.insert(payments).values({
        orderId: order!.id,
        method: 'COD',
        status: 'success',
        amountEtb: line,
        txRef: `T-${serial}`,
        ...payment,
      });
    }
    return order!;
  }

  it('answers with zeros for an empty store', async () => {
    const cookie = await staff();
    for (const range of ['today', '7d', '30d', '90d']) {
      const { body } = await load(cookie, range).expect(200);
      expect(body.metrics.sales).toEqual({ value: 0, previous: 0 });
      expect(body.series).toHaveLength(
        { today: 24, '7d': 7, '30d': 30, '90d': 90 }[range]!,
      );
      expect(body.stock.items).toEqual([]);
    }
    await load(cookie, 'year').expect(400);
  });

  it('adds up sales and compares them with the period before', async () => {
    const cookie = await staff();
    const [parent] = await ctx.db
      .insert(categories)
      .values({ name: 'Laptops', slug: 'laptops' })
      .returning();
    const [child] = await ctx.db
      .insert(categories)
      .values({ name: 'Business', slug: 'business', parentId: parent!.id })
      .returning();
    const product = await addProduct({ categoryId: child!.id });
    const [buyer] = await ctx.db
      .insert(customers)
      .values({ fullName: 'Abel', email: 'abel@gibe.et' })
      .returning();

    await addOrder(2 * DAY, product, 3);
    await addOrder(DAY, product, 1, { customerId: buyer!.id });
    await addOrder(10 * DAY, product, 2); // the seven days before, same buyer as the first
    // Not sales: unpaid, test money, too old.
    await addOrder(DAY, product, 5, {
      paymentStatus: 'pending',
      reservationExpiresAt: new Date(Date.now() + HOUR),
    });
    await addOrder(DAY, product, 7, {}, { method: 'CHAPA', mode: 'test' });
    await addOrder(40 * DAY, product, 9);

    const { body } = await load(cookie, '7d').expect(200);
    expect(body.metrics).toEqual({
      sales: { value: 4000, previous: 2000 },
      orders: { value: 3, previous: 1 },
      average: { value: 2000, previous: 2000 },
      buyers: { value: 2, previous: 1 },
    });
    expect(body.returningBuyers).toBe(1);
    expect(body.testOrders).toBe(1);
    const sum = (side: 'current' | 'previous') =>
      body.series.reduce(
        (total: number, point: Record<string, { sales: number } | null>) =>
          total + (point[side]?.sales ?? 0),
        0,
      );
    expect(sum('current')).toBe(4000);
    expect(sum('previous')).toBe(2000);
    expect(body.series.at(-3).current.sales).toBe(3000);

    expect(body.categories).toEqual([
      { name: 'Laptops', units: 4, salesEtb: '4000.00' },
    ]);
    expect(body.zones).toEqual([
      { name: 'Bole', orders: 2, salesEtb: '4000.00' },
    ]);
    expect(body.paymentMethods).toEqual([
      { method: 'cod', orders: 2, salesEtb: '4000.00' },
    ]);
    expect(body.products[0]).toMatchObject({
      units: 4,
      salesEtb: '4000.00',
      previousSalesEtb: '2000.00',
      available: 50,
    });
    const outcomes = Object.fromEntries(
      body.outcomes.map((row: { outcome: string; orders: number }) => [
        row.outcome,
        row.orders,
      ]),
    );
    expect(outcomes).toEqual({ paid: 2, waiting: 1 });
  });

  it('shows waiting work and stock that is running out', async () => {
    const cookie = await staff();
    const out = await addProduct({ name: 'Gone', stockQty: 0 });
    const low = await addProduct({ name: 'Nearly', stockQty: 3 });
    await addProduct({ name: 'Plenty' });
    const due = new Date(Date.now() + HOUR);
    await addOrder(HOUR, low, 1); // paid, to confirm
    await addOrder(2 * HOUR, low, 2, {
      paymentStatus: 'pending',
      paymentTiming: 'post',
      reservationExpiresAt: due,
    });
    await addOrder(HOUR, low, 1, { paymentStatus: 'awaiting_verification' });
    await addOrder(HOUR, low, 1, {
      stage: 'confirmed',
      confirmedAt: new Date(Date.now() - HOUR / 2),
    });

    const { body } = await load(cookie, 'today').expect(200);
    expect(body.queue).toMatchObject({
      confirm: 2,
      confirmDueAt: due.toISOString(),
      proofs: 1,
      proofsEtb: '1000.00',
      unpaid: 0,
      pack: 1,
      needsDriver: 0,
      handOver: 0,
      pickup: 0,
      chats: { messages: 0, chats: 0 },
    });
    expect(body.stock).toMatchObject({ outCount: 1, lowCount: 1 });
    expect(body.stock.items[0]).toMatchObject({
      productId: out.id,
      available: 0,
      daysLeft: null,
    });
    // 4 sold in 30 days and 3 left.
    expect(body.stock.items[1]).toMatchObject({
      productId: low.id,
      sold30: 4,
      daysLeft: 22,
    });
    const confirm = body.steps.find(
      (row: { step: string }) => row.step === 'confirm',
    );
    expect(confirm.minutes).toBeCloseTo(30, 0);
    expect(body.recentOrders).toHaveLength(4);
  });

  it('keeps orders and chats from staff who may not see them', async () => {
    await addOrder(HOUR, await addProduct(), 1);
    const { body } = await load(await staff('CATALOG')).expect(200);
    expect(body.recentOrders).toBeNull();
    expect(body.queue.chats).toBeNull();
    expect(JSON.stringify(body)).not.toContain('Hana');
    await ctx.http.get('/admin/dashboard').expect(401);
  });

  it('counts waiting work and searches only what the staff member may open', async () => {
    const laptop = await addProduct({
      name: 'ThinkPad 100% new',
      sku: 'TP-100',
    });
    await addProduct({ name: 'ThinkPad 100 used', sku: 'TP-101' });
    const paid = await addOrder(HOUR, laptop, 1, { stage: 'new' });
    await addOrder(HOUR, laptop, 1, { stage: 'confirmed' });
    await ctx.db.insert(customers).values({
      fullName: 'Hana Tesfaye',
      email: 'hana@example.et',
      passwordHash: 'x',
    });
    const get = (path: string, cookie: string) =>
      ctx.http.get(path).set('Cookie', cookie);

    const admin = await staff();
    const work = await get('/admin/work', admin).expect(200);
    expect(work.body).toEqual({
      confirm: 1,
      receipts: 0,
      dispatch: 1,
      refunds: 0,
      messages: 0,
      applications: 0,
      feedback: 0,
    });
    const found = await get('/admin/search?q=hana', admin).expect(200);
    expect(found.body.orders).toHaveLength(2);
    expect(found.body.customers).toMatchObject([{ email: 'hana@example.et' }]);
    const exact = await get(
      `/admin/search?q=${paid.orderNumber}`,
      admin,
    ).expect(200);
    expect(exact.body.orders[0].orderNumber).toBe(paid.orderNumber);
    // A percent sign is text, not a wildcard.
    const percent = await get('/admin/search?q=100%25', admin).expect(200);
    expect(percent.body.products).toMatchObject([
      { sku: 'TP-100', available: 50 },
    ]);
    await get('/admin/search?q=h', admin).expect(400);

    const catalog = await staff('CATALOG');
    const limited = await get('/admin/search?q=hana', catalog).expect(200);
    expect(limited.body).toMatchObject({ orders: [], customers: [] });
    const counts = await get('/admin/work', catalog).expect(200);
    expect(counts.body.confirm).toBe(0);
    await ctx.http.get('/admin/search?q=hana').expect(401);
  });
});
