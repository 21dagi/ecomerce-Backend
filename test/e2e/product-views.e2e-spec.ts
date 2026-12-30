import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { products, productViewStats } from '../../src/database/schema/index.js';
import { CatalogCache } from '../../src/modules/catalog/catalog.cache.js';
import { ProductViewsService } from '../../src/modules/product-views/product-views.service.js';
import { createTestApp, type TestAppContext } from './create-test-app.js';
import { firstCookiePair } from './factories.js';

const ORIGIN = 'http://localhost:3001';
const DAY = 24 * 60 * 60_000;

describe('Product viewers (e2e)', () => {
  let ctx: TestAppContext;
  let views: ProductViewsService;

  beforeAll(async () => {
    ctx = await createTestApp();
    views = ctx.app.get(ProductViewsService);
  });

  beforeEach(async () => {
    await ctx.resetState();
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
        priceEtb: '1000.00',
        stockQty: 5,
        ...over,
      })
      .returning();
    return row!;
  }

  const open = (id: string, cookie = '') =>
    ctx.http
      .post(`/products/${id}/view`)
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .expect(204);
  const total = async (id: string) =>
    (
      await ctx.db
        .select()
        .from(productViewStats)
        .where(eq(productViewStats.productId, id))
    )[0]?.viewers ?? 0;
  const shown = async (slug: string) => {
    await ctx.app.get(CatalogCache).invalidate();
    const page = await ctx.http.get(`/products/${slug}`).expect(200);
    const list = await ctx.http.get('/products').expect(200);
    const card = list.body.items.find(
      (item: { slug: string }) => item.slug === slug,
    );
    expect(card.viewers).toBe((page.body.product ?? page.body).viewers);
    return card.viewers as number | null;
  };

  it('counts a visitor once and shows it only when it is switched on', async () => {
    const product = await addProduct();
    const cookie = firstCookiePair(
      (await open(product.id)).headers['set-cookie'],
    );
    await open(product.id, cookie);
    await open(product.id, cookie);
    await views.saveTotals();
    expect(await total(product.id)).toBe(1);

    for (let i = 0; i < 4; i += 1) await open(product.id);
    await views.saveTotals();
    expect(await total(product.id)).toBe(5);
    expect(await shown(product.slug)).toBeNull();

    await ctx.db.update(products).set({ showViewers: true });
    expect(await shown(product.slug)).toBe(5);
    await ctx.db.update(productViewStats).set({ viewers: 4 });
    expect(await shown(product.slug)).toBeNull();
  });

  it('forgets visits after 7 days', async () => {
    const product = await addProduct();
    const now = Date.now();
    await views.record(product.id, 'a', now - 6 * DAY);
    await views.record(product.id, 'b', now - 6 * DAY);
    await views.record(product.id, 'a', now);
    await views.saveTotals(now);
    expect(await total(product.id)).toBe(2);
    await views.saveTotals(now + DAY);
    expect(await total(product.id)).toBe(1);
    await views.saveTotals(now + 7 * DAY);
    expect(await total(product.id)).toBe(0);
  });

  it('ignores products that are not in the shop', async () => {
    const hidden = await addProduct({ status: 'draft' });
    await open(hidden.id);
    await open(randomUUID());
    expect(await ctx.redis.keys('views:*')).toEqual([]);
  });
});
