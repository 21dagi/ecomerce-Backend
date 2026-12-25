import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ErrorCode } from '../../src/common/errors/error-codes.js';
import { dailyCategorySalesRollups } from '../../src/database/schema/index.js';
import { createTestApp, type TestAppContext } from './create-test-app.js';
import {
  createStaffUser,
  firstCookiePair,
  seedAccessControl,
} from './factories.js';

const ORIGIN = 'http://localhost:3001';

describe('Catalog brands, categories, bind and bulk (e2e)', () => {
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
    role: 'SUPER_ADMIN' | 'FINANCE' | 'CATALOG' = 'SUPER_ADMIN',
  ): Promise<string> {
    const email =
      role === 'FINANCE'
        ? 'finance@gibe.et'
        : role === 'CATALOG'
          ? 'catalog@gibe.et'
          : 'admin@gibe.et';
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

  it('creates, edits, hides and deletes a brand, moving its products', async () => {
    const cookie = await staffCookie();
    const created = await ctx.http
      .post('/admin/brands')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ name: 'Dell', website: 'https://dell.example', featured: true })
      .expect(201);
    expect(created.body.brand).toMatchObject({
      name: 'Dell',
      slug: 'dell',
      featured: true,
      status: 'active',
    });

    await ctx.http
      .post('/admin/brands')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ name: 'Dell' })
      .expect(409)
      .expect((res) => {
        expect(res.body.error.code).toBe(ErrorCode.NAME_IN_USE);
      });

    const replacement = await ctx.http
      .post('/admin/brands')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ name: 'HP' })
      .expect(201);

    const product = await ctx.http
      .post('/admin/products')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({
        name: 'Latitude 5440',
        sku: 'LAT-5440',
        brandId: created.body.brand.id,
        status: 'draft',
        priceEtb: '45000.00',
      })
      .expect(201);

    await ctx.http
      .patch(`/admin/brands/${created.body.brand.id}`)
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ status: 'hidden', featured: false })
      .expect(200)
      .expect((res) => {
        expect(res.body.brand.status).toBe('hidden');
      });

    const publicHidden = await ctx.http.get('/brands').expect(200);
    expect(publicHidden.body.items.map((row: { name: string }) => row.name)).toEqual(
      ['HP'],
    );

    await ctx.http
      .delete(`/admin/brands/${created.body.brand.id}`)
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ replacementId: replacement.body.brand.id })
      .expect(204);

    const moved = await ctx.http
      .get(`/admin/products/${product.body.product.id}`)
      .set('Cookie', cookie)
      .expect(200);
    expect(moved.body.product.brandId).toBe(replacement.body.brand.id);

    const catalog = await staffCookie('CATALOG');
    await ctx.http
      .post('/admin/brands')
      .set('Origin', ORIGIN)
      .set('Cookie', catalog)
      .send({ name: 'Lenovo' })
      .expect(201);

    const finance = await staffCookie('FINANCE');
    await ctx.http.get('/admin/brands').set('Cookie', finance).expect(403);
    await ctx.http
      .post('/admin/brands')
      .set('Origin', ORIGIN)
      .set('Cookie', finance)
      .send({ name: 'Asus' })
      .expect(403);
  });

  it('creates a child category, then deletes the parent without deleting the child', async () => {
    const cookie = await staffCookie();
    const parent = await ctx.http
      .post('/admin/categories')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ name: 'Laptops', slug: 'laptops' })
      .expect(201);
    const child = await ctx.http
      .post('/admin/categories')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({
        name: 'Ultrabooks',
        slug: 'ultrabooks',
        parentId: parent.body.category.id,
      })
      .expect(201);
    expect(child.body.category.parentId).toBe(parent.body.category.id);

    await ctx.http
      .post('/admin/categories')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({
        name: 'Too deep',
        parentId: child.body.category.id,
      })
      .expect(400)
      .expect((res) => {
        expect(res.body.error.code).toBe(ErrorCode.CATEGORY_PARENT_INVALID);
      });

    const replacement = await ctx.http
      .post('/admin/categories')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ name: 'Computers', slug: 'computers' })
      .expect(201);

    const product = await ctx.http
      .post('/admin/products')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({
        name: 'Latitude 5440',
        sku: 'LAT-5440',
        categoryId: parent.body.category.id,
        status: 'draft',
        priceEtb: '45000.00',
      })
      .expect(201);

    await ctx.http
      .delete(`/admin/categories/${parent.body.category.id}`)
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ replacementId: replacement.body.category.id })
      .expect(204);

    const moved = await ctx.http
      .get(`/admin/products/${product.body.product.id}`)
      .set('Cookie', cookie)
      .expect(200);
    expect(moved.body.product.categoryId).toBe(replacement.body.category.id);

    const listed = await ctx.http
      .get('/admin/categories')
      .set('Cookie', cookie)
      .expect(200);
    const remainingChild = listed.body.items.find(
      (row: { id: string }) => row.id === child.body.category.id,
    );
    expect(remainingChild).toMatchObject({
      name: 'Ultrabooks',
      parentId: null,
    });

    const finance = await staffCookie('FINANCE');
    await ctx.http
      .post('/admin/categories')
      .set('Origin', ORIGIN)
      .set('Cookie', finance)
      .send({ name: 'Printers' })
      .expect(403);
  });

  it('refuses to delete a category that sales reports still use', async () => {
    const cookie = await staffCookie();
    const category = await ctx.http
      .post('/admin/categories')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ name: 'Laptops', slug: 'laptops' })
      .expect(201);

    await ctx.db.insert(dailyCategorySalesRollups).values({
      day: '2026-12-24',
      categoryId: category.body.category.id,
      quantity: 1,
      salesEtb: '45000.00',
    });

    await ctx.http
      .delete(`/admin/categories/${category.body.category.id}`)
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ replacementId: null })
      .expect(409)
      .expect((res) => {
        expect(res.body.error.code).toBe(ErrorCode.CONFLICT);
      });
  });

  it('binds products to a brand and runs bulk status and delete', async () => {
    const cookie = await staffCookie();
    const brand = await ctx.http
      .post('/admin/brands')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ name: 'Dell' })
      .expect(201);
    const first = await ctx.http
      .post('/admin/products')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ name: 'Switch 24', sku: 'SW-24', status: 'draft', stockQty: 2 })
      .expect(201);
    const second = await ctx.http
      .post('/admin/products')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ name: 'Switch 48', sku: 'SW-48', status: 'draft', stockQty: 1 })
      .expect(201);

    await ctx.http
      .post('/admin/products/bind')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({
        field: 'brandId',
        termId: brand.body.brand.id,
        productIds: [first.body.product.id],
      })
      .expect(201);

    const bound = await ctx.http
      .get(`/admin/products/${first.body.product.id}`)
      .set('Cookie', cookie)
      .expect(200);
    expect(bound.body.product.brandId).toBe(brand.body.brand.id);
    const unbound = await ctx.http
      .get(`/admin/products/${second.body.product.id}`)
      .set('Cookie', cookie)
      .expect(200);
    expect(unbound.body.product.brandId).toBeNull();

    const hidden = await ctx.http
      .post('/admin/products/bulk')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({
        action: 'status',
        ids: [first.body.product.id, second.body.product.id],
        status: 'hidden',
      })
      .expect(201);
    expect(hidden.body.results.every((row: { ok: boolean }) => row.ok)).toBe(
      true,
    );

    await ctx.http
      .delete(`/admin/products/${first.body.product.id}`)
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .expect(204);
    await ctx.http
      .get(`/admin/products/${first.body.product.id}`)
      .set('Cookie', cookie)
      .expect(404);

    const bulkDelete = await ctx.http
      .post('/admin/products/bulk')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ action: 'delete', ids: [second.body.product.id] })
      .expect(201);
    expect(bulkDelete.body.results[0]).toMatchObject({
      id: second.body.product.id,
      ok: true,
      archived: false,
    });
  });

  it('rejects unauthenticated brand and category reads', async () => {
    await ctx.http.get('/admin/brands').expect(401);
    await ctx.http.get('/admin/categories').expect(401);
    await ctx.http.get('/admin/attributes').expect(401);
  });
});
