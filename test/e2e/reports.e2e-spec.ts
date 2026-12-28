import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  auditLogs,
  brands,
  categories,
  deliveryZones,
  orderItems,
  orders,
  payments,
  products,
  refunds,
  stockMovements,
} from '../../src/database/schema/index.js';
import { REPORT_NAMES } from '../../src/modules/reports/dto/report.query.js';
import { REPORT_TABLES } from '../../src/modules/reports/report-tables.js';
import { createTestApp, type TestAppContext } from './create-test-app.js';
import {
  createStaffUser,
  firstCookiePair,
  seedAccessControl,
} from './factories.js';

const ORIGIN = 'http://localhost:3001';
const DAY = 86_400_000;
const day = (ago: number) =>
  new Date(Date.now() - ago * DAY + 3 * 3_600_000).toISOString().slice(0, 10);

type Product = typeof products.$inferSelect;
type Row = Record<string, string | number | null>;

describe('Reports (e2e)', () => {
  let ctx: TestAppContext;
  let zoneId: string;
  let serial = 0;
  let cookie: string;

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  beforeEach(async () => {
    await ctx.resetState();
    await seedAccessControl(ctx.db);
    const [zone] = await ctx.db
      .insert(deliveryZones)
      .values({ name: 'Bole', region: 'Addis Ababa', feeEtb: '100.00' })
      .returning();
    zoneId = zone!.id;
    cookie = await signIn('SUPER_ADMIN');
  });
  afterAll(async () => {
    await ctx.close();
  });

  async function signIn(role: 'SUPER_ADMIN' | 'CATALOG' | 'FINANCE') {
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

  const get = (path: string, query: Record<string, string | number> = {}) =>
    ctx.http.get(`/admin/reports/${path}`).query(query).set('Cookie', cookie);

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
        costEtb: '700.00',
        stockQty: 50,
        ...over,
      })
      .returning();
    return row!;
  }

  /** One paid order with a delivery fee of 100, `daysAgo` days ago. */
  async function addOrder(
    daysAgo: number,
    lines: [Product, number][],
    over: Partial<typeof orders.$inferInsert> = {},
    payment: Partial<typeof payments.$inferInsert> = {},
  ) {
    serial += 1;
    const subtotal = lines.reduce(
      (sum, [product, quantity]) => sum + Number(product.priceEtb) * quantity,
      0,
    );
    const total = (subtotal + 100).toFixed(2);
    const [order] = await ctx.db
      .insert(orders)
      .values({
        orderNumber: `GIBE-R-${serial}`,
        customerName: 'Hana Tesfaye',
        phone: '+251911234567',
        zoneId,
        deliveryZoneName: 'Bole',
        deliveryRegion: 'Addis Ababa',
        deliveryAddress: 'Atlas',
        fulfillmentType: 'Delivery',
        subtotalEtb: subtotal.toFixed(2),
        deliveryFeeEtb: '100.00',
        totalEtb: total,
        paymentMethod: 'BANK_TRANSFER',
        paymentStatus: 'success',
        placedAt: new Date(Date.now() - daysAgo * DAY),
        ...over,
      })
      .returning();
    await ctx.db.insert(orderItems).values(
      lines.map(([product, quantity]) => ({
        orderId: order!.id,
        productId: product.id,
        productName: product.name,
        sku: product.sku,
        quantity,
        unitPriceEtb: product.priceEtb,
        lineTotalEtb: (Number(product.priceEtb) * quantity).toFixed(2),
      })),
    );
    if ((over.paymentStatus ?? 'success') === 'success') {
      await ctx.db.insert(payments).values({
        orderId: order!.id,
        method: 'BANK_TRANSFER',
        status: 'success',
        amountEtb: total,
        txRef: `R-${serial}`,
        ...payment,
      });
    }
    return order!;
  }

  async function shop() {
    const [laptops, printers] = await ctx.db
      .insert(categories)
      .values([
        { name: 'Laptops', slug: 'laptops' },
        { name: 'Printers', slug: 'printers' },
      ])
      .returning();
    const [business] = await ctx.db
      .insert(categories)
      .values({ name: 'Business', slug: 'business', parentId: laptops!.id })
      .returning();
    const [dell] = await ctx.db
      .insert(brands)
      .values({ name: 'Dell', slug: 'dell' })
      .returning();
    const laptop = await addProduct({
      categoryId: business!.id,
      brandId: dell!.id,
      createdAt: new Date(Date.now() - 60 * DAY),
    });
    const printer = await addProduct({
      name: 'PIXMA',
      priceEtb: '500.00',
      costEtb: null,
      categoryId: printers!.id,
      createdAt: new Date(Date.now() - 5 * DAY),
    });
    const never = await addProduct({
      name: 'Dusty',
      categoryId: laptops!.id,
      createdAt: new Date(Date.now() - 90 * DAY),
    });
    return { laptops, printers, business, dell, laptop, printer, never };
  }

  const week = { from: day(6), to: day(0) };

  it('answers every report for an empty store, also without dates', async () => {
    for (const name of REPORT_NAMES) {
      const { body } = await get(name).expect(200);
      expect(body.rows, name).toEqual([]);
      expect(body.total).toBe(0);
    }
    const { body } = await get('overview').expect(200);
    expect(body.current.sales).toBe(0);
    expect(body.previous).toBeNull();
    expect(body.series).toHaveLength(1);
  });

  it('gives every column it promises, and sorts and exports by each', async () => {
    const { laptop } = await shop();
    const order = await addOrder(1, [[laptop, 2]]);
    await ctx.db.insert(stockMovements).values({
      productId: laptop.id,
      productName: laptop.name,
      sku: laptop.sku,
      delta: -2,
      quantityAfter: 48,
      reason: 'Order',
      orderId: order.id,
    });
    for (const name of REPORT_NAMES) {
      for (const { key } of REPORT_TABLES[name].columns) {
        const { body } = await get(name, { ...week, sort: key }).expect(200);
        for (const row of body.rows) expect(row, name).toHaveProperty(key);
      }
    }
    const { body } = await get('history', week).expect(200);
    expect(body.rows[0]).toMatchObject({
      change: -2,
      after: 48,
      reference: order.orderNumber,
      customer: 'Hana Tesfaye',
    });
  });

  it('separates what sells from what does not', async () => {
    const { laptop, printer, never, laptops } = await shop();
    await addOrder(1, [
      [laptop, 2],
      [printer, 1],
    ]);
    await addOrder(2, [[laptop, 3]], {
      paymentStatus: 'pending',
      reservationExpiresAt: new Date(Date.now() + DAY),
    });
    await addOrder(9, [[laptop, 1]]);
    // Test money is not a sale.
    await addOrder(1, [[laptop, 7]], {}, { method: 'CHAPA', mode: 'test' });

    const best = (await get('products', week).expect(200)).body;
    expect(best.rows.map((row: Row) => row.name)).toEqual([
      'Latitude 5440',
      'PIXMA',
      'Dusty',
    ]);
    expect(best.rows[0]).toMatchObject({
      orders: 2,
      ordered: 5,
      sold: 2,
      sales: '2000.00',
      previous: '1000.00',
      profit: '600.00',
      share: 80,
      inStock: 50,
      idleDays: 1,
    });
    expect(best.rows[1].profit).toBeNull(); // no cost price
    expect(best.rows[2]).toMatchObject({ sold: 0, idleDays: 90 });
    expect(best.totals).toMatchObject({ ordered: 6, sales: '2500.00' });

    const unsold = (await get('products', { ...week, show: 'unsold' })).body;
    expect(unsold.rows.map((row: Row) => row.name)).toEqual(['Dusty']);

    // Only products registered in the last week.
    const fresh = (
      await get('products', { ...week, registeredFrom: day(7) }).expect(200)
    ).body;
    expect(fresh.rows.map((row: Row) => row.name)).toEqual(['PIXMA']);

    const groups = (await get('categories', week).expect(200)).body;
    expect(groups.rows[0]).toMatchObject({
      name: 'Laptops',
      products: 2,
      unsold: 1,
      orders: 2,
      sold: 2,
      sales: '2000.00',
    });
    // Inside a category: its subcategories.
    const inside = (await get('categories', { ...week, category: laptops!.id }))
      .body;
    expect(inside.rows.map((row: Row) => row.name)).toEqual([
      'Business',
      'Laptops',
    ]);
    expect(never.name).toBe('Dusty');
  });

  it('counts whole orders, or only the lines of the chosen products', async () => {
    const { laptop, printer, dell } = await shop();
    const order = await addOrder(1, [
      [laptop, 2],
      [printer, 1],
    ]);
    await addOrder(8, [[laptop, 1]]);
    await addOrder(1, [[laptop, 1]], {}, { method: 'CHAPA', mode: 'test' });

    const all = (await get('overview', week).expect(200)).body;
    expect(all.basis).toBe('orders');
    expect(all.current).toMatchObject({
      sales: 2600,
      orders: 1,
      units: 3,
      average: 2600,
      buyers: 1,
      returningBuyers: 1,
      profit: 600,
      delivery: 100,
    });
    expect(all.previous.sales).toBe(1100);
    expect(all.uncostedUnits).toBe(1);
    expect(all.series).toHaveLength(7);
    const sum = (side: 'current' | 'previous') =>
      all.series.reduce(
        (total: number, point: Record<string, { sales: number }>) =>
          total + point[side]!.sales,
        0,
      );
    expect([sum('current'), sum('previous')]).toEqual([2600, 1100]);

    const some = (await get('overview', { ...week, brand: dell!.id })).body;
    expect(some.basis).toBe('products');
    expect(some.current).toMatchObject({ sales: 2000, units: 2, orders: 1 });
    expect(some.testOrders).toBe(1);

    const one = (await get('overview', { ...week, product: printer.id })).body;
    expect(one.product).toMatchObject({ name: 'PIXMA', category: 'Printers' });
    expect(one.current.sales).toBe(500);
    // Only test orders with this product are mentioned.
    expect(one.testOrders).toBe(0);

    // The parts always add up to the whole.
    for (const name of ['payments', 'zones', 'customers'] as const) {
      const { body } = await get(name, week).expect(200);
      expect(body.totals[name === 'customers' ? 'spent' : 'sales']).toBe(
        '2600.00',
      );
    }

    const [payment] = await ctx.db
      .select()
      .from(payments)
      .where(eq(payments.orderId, order.id));
    await ctx.db.insert(refunds).values({
      orderId: order.id,
      paymentId: payment!.id,
      amountEtb: '500.00',
      reason: 'Broken',
      status: 'refunded',
      refundedAt: new Date(),
    });
    const after = (await get('overview', week).expect(200)).body;
    expect(after.current.refunded).toBe(500);
    const list = (await get('refunds', week).expect(200)).body;
    expect(list.rows[0]).toMatchObject({ state: 'Refunded', reason: 'Broken' });
  });

  it('searches, pages and refuses wrong input', async () => {
    const { laptop } = await shop();
    for (let index = 0; index < 27; index += 1) {
      await addOrder(1, [[laptop, 1]], { customerName: `Buyer ${index}` });
    }
    const second = (await get('orders', { ...week, page: 2 }).expect(200)).body;
    expect([second.total, second.rows.length]).toEqual([27, 2]);
    const found = (await get('orders', { ...week, q: 'buyer 26' })).body;
    expect(found.total).toBe(1);
    // Typed signs are searched for as they are.
    expect((await get('orders', { ...week, q: '%' })).body.total).toBe(0);

    await get('orders', { from: day(0), to: day(6) }).expect(400);
    await get('orders', { from: 'yesterday' }).expect(400);
    await get('orders', { category: 'laptops' }).expect(400);
    await get('nothing').expect(400);
    // An unknown column falls back to the usual order.
    const odd = await get('orders', { ...week, sort: 'phone; drop' });
    expect([odd.status, odd.body.sort]).toEqual([200, 'placedAt']);
  });

  it('exports the filtered report to Excel and logs who did it', async () => {
    const { laptop } = await shop();
    await addOrder(1, [[laptop, 2]]);
    for (const report of ['all', ...REPORT_NAMES]) {
      const file = await get('export', { ...week, report })
        .buffer()
        .parse((response, done) => {
          const parts: Buffer[] = [];
          response.on('data', (part: Buffer) => parts.push(part));
          response.on('end', () => done(null, Buffer.concat(parts)));
        })
        .expect(200);
      expect(file.headers['content-type']).toContain('spreadsheetml');
      expect(file.headers['content-disposition']).toContain(
        `gibe-${report === 'all' ? 'reports' : report}-${week.from}-to-${week.to}.xlsx`,
      );
      expect((file.body as Buffer).subarray(0, 2).toString()).toBe('PK');
    }
    const logged = await ctx.db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, 'report.export'));
    expect(logged).toHaveLength(REPORT_NAMES.length + 1);
  });

  it('shows staff only what their role allows', async () => {
    cookie = await signIn('CATALOG');
    await get('overview').expect(403);
    await get('export', { report: 'products' }).expect(403);
    cookie = await signIn('FINANCE');
    const { body } = await get('options').expect(200);
    expect(body.reports).toContain('orders');
  });
});
