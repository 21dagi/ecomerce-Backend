import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ErrorCode } from '../../src/common/errors/error-codes.js';
import { createTestApp, type TestAppContext } from './create-test-app.js';
import {
  createStaffUser,
  firstCookiePair,
  seedAccessControl,
} from './factories.js';

const ORIGIN = 'http://localhost:3001';

/** 1×1 PNG */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

describe('Catalog public products (e2e)', () => {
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

  async function staffCookie(): Promise<string> {
    await createStaffUser(ctx.db, ctx.env, {
      email: 'admin@gibe.et',
      password: 'admin-password-1234',
      role: 'SUPER_ADMIN',
    });
    const loginRes = await ctx.http
      .post('/admin/auth/login')
      .set('Origin', ORIGIN)
      .send({ email: 'admin@gibe.et', password: 'admin-password-1234' })
      .expect(200);
    return firstCookiePair(loginRes.headers['set-cookie']);
  }

  async function uploadProductImage(cookie: string) {
    const started = await ctx.http
      .post('/admin/media/uploads')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({
        kind: 'product',
        mimeType: 'image/png',
        byteSize: PNG.byteLength,
      })
      .expect(201);
    const put = await fetch(started.body.uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'image/png' },
      body: PNG,
    });
    expect(put.ok).toBe(true);
    const confirmed = await ctx.http
      .post(`/admin/media/${started.body.id}/confirm`)
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .expect(201);
    return confirmed.body.id as string;
  }

  async function publishProduct(
    cookie: string,
    input: {
      name: string;
      sku: string;
      brandId: string;
      categoryId: string;
      priceEtb: string;
      compareEtb?: string;
      costEtb?: string;
      stockQty?: number;
      featured?: boolean;
      shortDescription?: string;
      description?: string;
      accessories?: string[];
      extraSpecs?: { label: string; value: string }[];
    },
  ) {
    const created = await ctx.http
      .post('/admin/products')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({
        name: input.name,
        sku: input.sku,
        brandId: input.brandId,
        categoryId: input.categoryId,
        priceEtb: input.priceEtb,
        compareEtb: input.compareEtb,
        costEtb: input.costEtb,
        stockQty: input.stockQty ?? 4,
        featured: input.featured ?? false,
        shortDescription: input.shortDescription,
        description: input.description,
        accessories: input.accessories,
        extraSpecs: input.extraSpecs,
        status: 'draft',
      })
      .expect(201);
    const mediaId = await uploadProductImage(cookie);
    const published = await ctx.http
      .patch(`/admin/products/${created.body.product.id}`)
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ status: 'active', images: [{ mediaId }] })
      .expect(200);
    return published.body.product as {
      id: string;
      slug: string;
      name: string;
    };
  }

  it('lists, searches and filters active products without auth or cost', async () => {
    const cookie = await staffCookie();
    const dell = await ctx.http
      .post('/admin/brands')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ name: 'Dell' })
      .expect(201);
    const hp = await ctx.http
      .post('/admin/brands')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ name: 'HP' })
      .expect(201);
    const laptops = await ctx.http
      .post('/admin/categories')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ name: 'Laptops', slug: 'laptops' })
      .expect(201);
    const monitors = await ctx.http
      .post('/admin/categories')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ name: 'Monitors', slug: 'monitors' })
      .expect(201);

    const laptop = await publishProduct(cookie, {
      name: 'Latitude 5440',
      sku: 'LAT-5440',
      brandId: dell.body.brand.id,
      categoryId: laptops.body.category.id,
      priceEtb: '45000.00',
      compareEtb: '49000.00',
      costEtb: '32000.00',
      featured: true,
      shortDescription: '14-inch business laptop',
      description: 'Reliable office laptop for staff.',
      accessories: ['USB-C charger'],
      extraSpecs: [{ label: 'Memory', value: '16 GB' }],
    });
    await publishProduct(cookie, {
      name: 'ProBook 450',
      sku: 'HP-450',
      brandId: hp.body.brand.id,
      categoryId: laptops.body.category.id,
      priceEtb: '52000.00',
      stockQty: 2,
    });
    await publishProduct(cookie, {
      name: 'Dell 27-inch Monitor',
      sku: 'DEL-P27',
      brandId: dell.body.brand.id,
      categoryId: monitors.body.category.id,
      priceEtb: '18000.00',
    });

    const listed = await ctx.http.get('/products').expect(200);
    expect(listed.body.total).toBe(3);
    expect(listed.body.page).toBe(1);
    expect(listed.body.items).toHaveLength(3);
    expect(JSON.stringify(listed.body)).not.toMatch(/cost/i);
    expect(listed.body.items[0]).not.toHaveProperty('costEtb');

    const searched = await ctx.http
      .get('/products')
      .query({ q: 'Latitude' })
      .expect(200);
    expect(searched.body.items.map((row: { sku: string }) => row.sku)).toEqual([
      'LAT-5440',
    ]);

    const byBrand = await ctx.http
      .get('/products')
      .query({ brand: 'Dell', category: 'Laptops' })
      .expect(200);
    expect(byBrand.body.items).toHaveLength(1);
    expect(byBrand.body.items[0].id).toBe(laptop.id);

    const priced = await ctx.http
      .get('/products')
      .query({ minPrice: '20000', maxPrice: '50000', sort: 'price_asc' })
      .expect(200);
    expect(priced.body.items.map((row: { sku: string }) => row.sku)).toEqual([
      'LAT-5440',
    ]);

    const featured = await ctx.http
      .get('/products')
      .query({ featured: 'true' })
      .expect(200);
    expect(featured.body.items).toHaveLength(1);

    const byIds = await ctx.http
      .get('/products')
      .query({ ids: laptop.id })
      .expect(200);
    expect(byIds.body.items).toHaveLength(1);
    expect(byIds.body.items[0].priceEtb).toBe('45000.00');
    expect(byIds.body.items[0].originalPriceEtb).toBe('49000.00');
  });

  it('returns a product by slug, related items, and 404 for hidden products', async () => {
    const cookie = await staffCookie();
    const brand = await ctx.http
      .post('/admin/brands')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ name: 'Dell' })
      .expect(201);
    const category = await ctx.http
      .post('/admin/categories')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ name: 'Laptops', slug: 'laptops' })
      .expect(201);

    const first = await publishProduct(cookie, {
      name: 'Latitude 5440',
      sku: 'LAT-5440',
      brandId: brand.body.brand.id,
      categoryId: category.body.category.id,
      priceEtb: '45000.00',
      costEtb: '31000.00',
    });
    const second = await publishProduct(cookie, {
      name: 'Latitude 5450',
      sku: 'LAT-5450',
      brandId: brand.body.brand.id,
      categoryId: category.body.category.id,
      priceEtb: '47000.00',
    });

    const page = await ctx.http.get(`/products/${first.slug}`).expect(200);
    expect(page.body.product).toMatchObject({
      id: first.id,
      slug: first.slug,
      name: 'Latitude 5440',
      brand: 'Dell',
      category: 'Laptops',
      sku: 'LAT-5440',
    });
    expect(page.body.product).not.toHaveProperty('costEtb');
    expect(JSON.stringify(page.body)).not.toMatch(/cost/i);
    expect(page.body.product.specs.map((row: { label: string }) => row.label)).toEqual(
      expect.arrayContaining(['SKU']),
    );

    const related = await ctx.http
      .get(`/products/${first.slug}/related`)
      .expect(200);
    expect(related.body.items.map((row: { id: string }) => row.id)).toEqual([
      second.id,
    ]);

    await ctx.http
      .patch(`/admin/products/${first.id}`)
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ status: 'hidden' })
      .expect(200);

    await ctx.http
      .get(`/products/${first.slug}`)
      .expect(404)
      .expect((res) => {
        expect(res.body.error.code).toBe(ErrorCode.NOT_FOUND);
      });
    const afterHide = await ctx.http.get('/products').expect(200);
    expect(afterHide.body.items.map((row: { id: string }) => row.id)).toEqual([
      second.id,
    ]);

    const draft = await ctx.http
      .post('/admin/products')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({
        name: 'Draft Latitude',
        sku: 'LAT-DRAFT',
        brandId: brand.body.brand.id,
        categoryId: category.body.category.id,
        priceEtb: '40000.00',
        status: 'draft',
      })
      .expect(201);
    await ctx.http.get(`/products/${draft.body.product.slug}`).expect(404);
  });
});
