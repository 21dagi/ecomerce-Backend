import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ErrorCode } from '../../src/common/errors/error-codes.js';
import { createTestApp, type TestAppContext } from './create-test-app.js';
import {
  createStaffUser,
  firstCookiePair,
  seedAccessControl,
} from './factories.js';

const ORIGIN = 'http://localhost:3001';

describe('Catalog brands and categories (e2e)', () => {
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

  it('creates, lists, updates and deletes a brand, and refuses a customer cookie', async () => {
    const cookie = await staffCookie();

    const created = await ctx.http
      .post('/admin/brands')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ name: 'Dell', slug: 'dell', country: 'USA', featured: true })
      .expect(201);
    expect(created.body.brand).toMatchObject({
      name: 'Dell',
      slug: 'dell',
      country: 'USA',
      featured: true,
      productCount: 0,
    });

    await ctx.http
      .post('/admin/brands')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ name: 'dell', slug: 'dell-2' })
      .expect(409)
      .expect((res) => {
        expect(res.body.error.code).toBe(ErrorCode.NAME_IN_USE);
      });

    const listed = await ctx.http
      .get('/admin/brands')
      .set('Cookie', cookie)
      .expect(200);
    expect(listed.body.items).toHaveLength(1);

    const patched = await ctx.http
      .patch(`/admin/brands/${created.body.brand.id}`)
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ status: 'hidden', featured: false })
      .expect(200);
    expect(patched.body.brand.status).toBe('hidden');

    const publicList = await ctx.http.get('/brands').expect(200);
    expect(publicList.body.items).toHaveLength(0);

    await ctx.http
      .delete(`/admin/brands/${created.body.brand.id}`)
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ replacementId: null })
      .expect(204);

    const afterDelete = await ctx.http
      .get('/admin/brands')
      .set('Cookie', cookie)
      .expect(200);
    expect(afterDelete.body.items).toHaveLength(0);

    const customer = await ctx.http
      .post('/auth/register')
      .set('Origin', ORIGIN)
      .send({
        fullName: 'Buyer',
        email: 'buyer@gibe.et',
        password: 'customer-password-123',
      })
      .expect(201);
    await ctx.http
      .get('/admin/brands')
      .set('Cookie', firstCookiePair(customer.headers['set-cookie']))
      .expect(401);
  });

  it('creates a category tree, rejects a nested parent, and reassigns on delete', async () => {
    const cookie = await staffCookie();

    const laptops = await ctx.http
      .post('/admin/categories')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ name: 'Laptops', slug: 'laptops' })
      .expect(201);

    const gaming = await ctx.http
      .post('/admin/categories')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({
        name: 'Gaming',
        slug: 'gaming',
        parentId: laptops.body.category.id,
      })
      .expect(201);

    await ctx.http
      .post('/admin/categories')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({
        name: 'Too deep',
        parentId: gaming.body.category.id,
      })
      .expect(400)
      .expect((res) => {
        expect(res.body.error.code).toBe(ErrorCode.CATEGORY_PARENT_INVALID);
      });

    const listed = await ctx.http
      .get('/admin/categories')
      .set('Cookie', cookie)
      .expect(200);
    expect(listed.body.items).toHaveLength(2);

    await ctx.http
      .delete(`/admin/categories/${laptops.body.category.id}`)
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ replacementId: null })
      .expect(204);

    const after = await ctx.http
      .get('/admin/categories')
      .set('Cookie', cookie)
      .expect(200);
    expect(after.body.items).toHaveLength(1);
    expect(after.body.items[0].parentId).toBeNull();
  });

  it('forbids finance staff from writing brands', async () => {
    const cookie = await staffCookie('FINANCE');
    await ctx.http
      .post('/admin/brands')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ name: 'Dell' })
      .expect(403);
  });
});
