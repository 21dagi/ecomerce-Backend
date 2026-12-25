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

describe('Catalog attributes and signed media (e2e)', () => {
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

  it('creates a select attribute, binds a category, and rejects finance writes', async () => {
    const cookie = await staffCookie();
    const category = await ctx.http
      .post('/admin/categories')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ name: 'Laptops', slug: 'laptops' })
      .expect(201);

    const created = await ctx.http
      .post('/admin/attributes')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({
        name: 'Memory',
        type: 'select',
        options: ['8 GB', '16 GB'],
        filterable: true,
        categoryIds: [category.body.category.id],
      })
      .expect(201);
    expect(created.body.attribute).toMatchObject({
      name: 'Memory',
      slug: 'memory',
      type: 'select',
      options: ['8 GB', '16 GB'],
      filterable: true,
      categoryIds: [category.body.category.id],
      productCount: 0,
    });

    const listed = await ctx.http
      .get('/admin/categories')
      .set('Cookie', cookie)
      .expect(200);
    expect(listed.body.items[0].attributeIds).toContain(
      created.body.attribute.id,
    );

    await ctx.http
      .patch(`/admin/attributes/${created.body.attribute.id}`)
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ required: true, options: ['8 GB', '16 GB', '32 GB'] })
      .expect(200)
      .expect((res) => {
        expect(res.body.attribute.required).toBe(true);
        expect(res.body.attribute.options).toEqual(['8 GB', '16 GB', '32 GB']);
      });

    const finance = await staffCookie('FINANCE');
    await ctx.http
      .post('/admin/attributes')
      .set('Origin', ORIGIN)
      .set('Cookie', finance)
      .send({ name: 'Capacity', type: 'text' })
      .expect(403);

    await ctx.http
      .delete(`/admin/attributes/${created.body.attribute.id}`)
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .expect(204);
  });

  it('rejects a select attribute with no options', async () => {
    const cookie = await staffCookie();
    await ctx.http
      .post('/admin/attributes')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ name: 'Wi-Fi', type: 'select', options: [] })
      .expect(400)
      .expect((res) => {
        expect(res.body.error.code).toBe(ErrorCode.VALIDATION_FAILED);
      });
  });

  it('starts a signed upload, stores the object, and confirms the public URL', async () => {
    const cookie = await staffCookie();
    const started = await ctx.http
      .post('/admin/media/uploads')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({
        kind: 'brand',
        mimeType: 'image/png',
        byteSize: PNG.byteLength,
      })
      .expect(201);
    expect(started.body.uploadUrl).toMatch(/^http/);
    expect(started.body.id).toBeTruthy();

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
    expect(confirmed.body.url).toContain('/gibe-public/brand/');
    expect(confirmed.body.mimeType).toBe('image/png');
  });

  it('refuses confirm before the object exists and refuses JPEG ads', async () => {
    const cookie = await staffCookie();
    const started = await ctx.http
      .post('/admin/media/uploads')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({
        kind: 'brand',
        mimeType: 'image/png',
        byteSize: PNG.byteLength,
      })
      .expect(201);

    await ctx.http
      .post(`/admin/media/${started.body.id}/confirm`)
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .expect(409)
      .expect((res) => {
        expect(res.body.error.code).toBe(ErrorCode.MEDIA_UPLOAD_INCOMPLETE);
      });

    await ctx.http
      .post('/admin/media/uploads')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ kind: 'ad', mimeType: 'image/jpeg', byteSize: 1200 })
      .expect(400)
      .expect((res) => {
        expect(res.body.error.code).toBe(ErrorCode.VALIDATION_FAILED);
      });
  });
});
