import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  productPriceHistory,
  products,
} from '../../src/database/schema/index.js';
import { createTestApp, type TestAppContext } from './create-test-app.js';
import {
  createStaffUser,
  firstCookiePair,
  seedAccessControl,
} from './factories.js';

const ORIGIN = 'http://localhost:3001';

/** Selling price, "before" price and days ago, oldest first. */
type Price = [price: number, before: number, daysAgo: number, cost?: number];

/** Noon in Addis Ababa, so "days ago" never falls on the day before. */
function noon(daysAgo: number): Date {
  const date = new Date(Date.now() + 3 * 3_600_000);
  date.setUTCHours(9, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() - daysAgo);
  return date;
}

describe('Hot deals (e2e)', () => {
  let ctx: TestAppContext;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  beforeEach(async () => {
    await ctx.resetState();
  });

  afterAll(async () => {
    await ctx.close();
  });

  async function add(
    name: string,
    prices: Price[],
    over: Partial<typeof products.$inferInsert> = {},
  ): Promise<string> {
    const [price, before] = prices.at(-1)!;
    const [row] = await ctx.db
      .insert(products)
      .values({
        name,
        slug: name.toLowerCase(),
        sku: `SKU-${name}`,
        status: 'active',
        priceEtb: price.toFixed(2),
        compareEtb: before.toFixed(2),
        stockQty: 5,
        publishedAt: noon(60),
        ...over,
      })
      .returning();
    await ctx.db.insert(productPriceHistory).values(
      prices.map(([priceEtb, compareEtb, daysAgo, cost]) => ({
        productId: row!.id,
        priceEtb: priceEtb.toFixed(2),
        compareEtb: compareEtb.toFixed(2),
        costEtb: cost?.toFixed(2) ?? null,
        createdAt: noon(daysAgo),
      })),
    );
    return row!.id;
  }

  async function names(path = '/hot-deals'): Promise<string[]> {
    const { body } = await ctx.http.get(path).expect(200);
    return (body.items as { name: string }[]).map((item) => item.name);
  }

  it('lists only discounted products that can be bought', async () => {
    await add('Deal', [[80, 100, 1]]);
    await add('Full', [[100, 0, 1]]);
    await add('Ended', [
      [80, 100, 3],
      [100, 0, 1],
    ]);
    await add('Sold', [[80, 100, 1]], { stockQty: 0 });
    await add('Hidden', [[80, 100, 1]], { status: 'draft' });

    expect(await names()).toEqual(['Deal']);
    expect(await names('/hot-deals/products')).toEqual(['Deal']);
    // A filter cannot bring full-price products back.
    expect(await names('/hot-deals/products?onSale=false')).toEqual(['Deal']);
    expect(await names('/hot-deals/products?sort=price_asc')).toEqual(['Deal']);
    expect(await names('/hot-deals/products?sort=week_sold')).toEqual(['Deal']);
  });

  it('puts the newest discount first, and the bigger one within a day', async () => {
    await add('OldHuge', [[10, 100, 9]]);
    await add('TodaySmall', [[95, 100, 0]]);
    await add('TodayBig', [[70, 100, 0]]);
    await add('Yesterday', [[50, 100, 1]]);
    // On sale as a draft for a week, but customers first saw it today.
    await add('Published', [[80, 100, 7]], { publishedAt: noon(0) });

    const order = ['TodayBig', 'Published', 'TodaySmall', 'Yesterday', 'OldHuge'];
    expect(await names()).toEqual(order);
    expect(await names('/hot-deals/products')).toEqual(order);
    expect(await names('/hot-deals/products?page=2&limit=2')).toEqual(
      order.slice(2, 4),
    );
  });

  it('counts only a new or deeper discount as news', async () => {
    await add('Middle', [[80, 100, 5]]);
    await add('CostOnly', [
      [81, 100, 8, 50],
      [81, 100, 0, 60],
    ]);
    await add('PriceUp', [
      [70, 100, 7],
      [82, 100, 0],
    ]);
    await add('BeforeUp', [
      [83, 100, 6],
      [83, 200, 0],
    ]);
    expect(await names()).toEqual(['Middle', 'BeforeUp', 'PriceUp', 'CostOnly']);

    await add('Deeper', [
      [90, 100, 20],
      [85, 100, 2],
    ]);
    await add('Again', [
      [80, 100, 20],
      [100, 0, 10],
      [84, 100, 1],
    ]);
    await ctx.redis.flushdb();
    expect((await names()).slice(0, 3)).toEqual(['Again', 'Deeper', 'Middle']);
  });

  it('shows a price change by staff at once', async () => {
    await seedAccessControl(ctx.db);
    await createStaffUser(ctx.db, ctx.env, {
      email: 'admin@gibe.et',
      password: 'admin-password-1234',
      role: 'SUPER_ADMIN',
    });
    const login = await ctx.http
      .post('/admin/auth/login')
      .set('Origin', ORIGIN)
      .send({ email: 'admin@gibe.et', password: 'admin-password-1234' })
      .expect(200);
    const id = await add('Mouse', [[100, 0, 9]]);
    await add('Keyboard', [[50, 100, 1]]);
    expect(await names()).toEqual(['Keyboard']);

    const setPrice = (priceEtb: string, compareEtb: string) =>
      ctx.http
        .patch('/admin/products/prices')
        .set('Origin', ORIGIN)
        .set('Cookie', firstCookiePair(login.headers['set-cookie']))
        .send({ items: [{ id, priceEtb, compareEtb }] })
        .expect(200);

    await setPrice('90.00', '100.00');
    expect(await names()).toEqual(['Mouse', 'Keyboard']);
    await setPrice('100.00', '0.00');
    expect(await names()).toEqual(['Keyboard']);
  });

  it('accepts the old sort in the normal product list', async () => {
    await add('Full', [[100, 0, 1]]);
    expect(await names('/products?sort=week_sold')).toEqual(['Full']);
    expect(await names('/products?sort=newest_deal')).toEqual(['Full']);
  });
});
