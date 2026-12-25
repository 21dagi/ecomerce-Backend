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

describe('Catalog products and inventory (e2e)', () => {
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

  async function staffCookie(
    role: 'SUPER_ADMIN' | 'FINANCE' = 'SUPER_ADMIN',
  ): Promise<string> {
    const email = role === 'FINANCE' ? 'finance@gibe.et' : 'admin@gibe.et';
    await createStaffUser(ctx.db, ctx.env, {
      email,
      password: 'admin-password-1234',
      role,
    });
    const loginRes = await ctx.http
      .post('/admin/auth/login')
      .set('Origin', ORIGIN)
      .send({ email, password: 'admin-password-1234' })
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

  it('creates a draft, refuses publish without an image, then publishes', async () => {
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

    const created = await ctx.http
      .post('/admin/products')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({
        name: 'Latitude 5440',
        sku: 'LAT-5440',
        brandId: brand.body.brand.id,
        categoryId: category.body.category.id,
        priceEtb: '45000.00',
        status: 'draft',
        stockQty: 4,
      })
      .expect(201);
    expect(created.body.product).toMatchObject({
      name: 'Latitude 5440',
      sku: 'LAT-5440',
      status: 'draft',
      priceEtb: '45000.00',
      stockQty: 4,
    });
    expect(created.body.product.costEtb).toBeNull();

    await ctx.http
      .patch(`/admin/products/${created.body.product.id}`)
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ status: 'active' })
      .expect(400)
      .expect((res) => {
        expect(res.body.error.code).toBe(ErrorCode.PRODUCT_NOT_PUBLISHABLE);
      });

    const mediaId = await uploadProductImage(cookie);
    const published = await ctx.http
      .patch(`/admin/products/${created.body.product.id}`)
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ status: 'active', images: [{ mediaId }] })
      .expect(200);
    expect(published.body.product.status).toBe('active');
    expect(published.body.product.images).toHaveLength(1);
    expect(published.body.product.imageFiles[0].mediaId).toBe(mediaId);

    const listed = await ctx.http
      .get('/admin/products')
      .set('Cookie', cookie)
      .expect(200);
    expect(listed.body.items[0]).toMatchObject({
      id: created.body.product.id,
      name: 'Latitude 5440',
      sku: 'LAT-5440',
      brandId: brand.body.brand.id,
      categoryId: category.body.category.id,
    });
    expect(listed.body.items[0].images.length).toBeGreaterThan(0);

    const copy = await ctx.http
      .post(`/admin/products/${created.body.product.id}/duplicate`)
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .expect(201);
    expect(copy.body.product.status).toBe('draft');
    expect(copy.body.product.stockQty).toBe(0);
    expect(copy.body.product.sku).not.toBe('LAT-5440');

    await ctx.http
      .post('/admin/products')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ name: 'Other', sku: 'LAT-5440', status: 'draft' })
      .expect(409)
      .expect((res) => {
        expect(res.body.error.code).toBe(ErrorCode.SKU_IN_USE);
      });
  });

  it('adjusts stock, writes a movement, and rejects finance writes', async () => {
    const cookie = await staffCookie();
    const created = await ctx.http
      .post('/admin/products')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ name: 'Switch 24', sku: 'SW-24', status: 'draft', stockQty: 2 })
      .expect(201);

    const adjusted = await ctx.http
      .post('/admin/inventory/adjust')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({
        productId: created.body.product.id,
        quantity: 9,
        reason: 'Received',
        note: 'Carton',
      })
      .expect(201);
    expect(adjusted.body.quantity).toBe(9);

    const movements = await ctx.http
      .get('/admin/inventory/movements')
      .set('Cookie', cookie)
      .expect(200);
    expect(movements.body.items[0]).toMatchObject({
      productId: created.body.product.id,
      sku: 'SW-24',
      delta: 7,
      after: 9,
      reason: 'Received',
      note: 'Carton',
    });

    const finance = await staffCookie('FINANCE');
    await ctx.http
      .post('/admin/inventory/adjust')
      .set('Origin', ORIGIN)
      .set('Cookie', finance)
      .send({
        productId: created.body.product.id,
        quantity: 1,
        reason: 'Damaged',
      })
      .expect(403);
  });

  it('rejects unauthenticated product reads', async () => {
    await ctx.http.get('/admin/products').expect(401);
    await ctx.http.get('/admin/inventory/movements').expect(401);
  });
});
