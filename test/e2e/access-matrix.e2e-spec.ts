import { Controller, Get } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ErrorCode } from '../../src/common/errors/error-codes.js';
import { createTestApp, type TestAppContext } from './create-test-app.js';
import {
  createStaffUser,
  firstCookiePair,
  seedAccessControl,
} from './factories.js';

const ORIGIN = 'http://localhost:3001';

/** Intentionally has no @Public(), @CustomerAuth(), or @StaffAuth() decorator. */
@Controller('test-unprotected')
class NoPolicyController {
  @Get()
  index() {
    return { leaked: true };
  }
}

describe('Access Matrix & CSRF (e2e)', () => {
  let ctx: TestAppContext;

  beforeAll(async () => {
    ctx = await createTestApp({ controllers: [NoPolicyController] });
  });

  beforeEach(async () => {
    await ctx.resetState();
    await seedAccessControl(ctx.db);
  });

  afterAll(async () => {
    await ctx.close();
  });

  it('enforces strict isolation between customer and staff cookies, and rejects unauthenticated requests', async () => {
    const custRes = await ctx.http
      .post('/auth/register')
      .set('Origin', ORIGIN)
      .send({
        fullName: 'Customer One',
        email: 'cust1@gibe.et',
        password: 'customer-password-123',
      })
      .expect(201);
    const customerCookie = firstCookiePair(custRes.headers['set-cookie']);

    await createStaffUser(ctx.db, ctx.env, {
      email: 'staff1@gibe.et',
      password: 'staff-password-1234',
      role: 'SUPER_ADMIN',
    });
    const staffRes = await ctx.http
      .post('/admin/auth/login')
      .set('Origin', ORIGIN)
      .send({ email: 'staff1@gibe.et', password: 'staff-password-1234' })
      .expect(200);
    const staffCookie = firstCookiePair(staffRes.headers['set-cookie']);

    // Customer cookie: /auth/me 200, /admin/auth/me 401
    await ctx.http.get('/auth/me').set('Cookie', customerCookie).expect(200);
    await ctx.http.get('/admin/auth/me').set('Cookie', customerCookie).expect(401);

    // Staff cookie: /admin/auth/me 200, /auth/me 401
    await ctx.http.get('/admin/auth/me').set('Cookie', staffCookie).expect(200);
    await ctx.http.get('/auth/me').set('Cookie', staffCookie).expect(401);

    // No cookie: both 401
    await ctx.http.get('/auth/me').expect(401);
    await ctx.http.get('/admin/auth/me').expect(401);
  });

  it('rejects cross-site Origin on POST with 403 ORIGIN_REJECTED', async () => {
    const res = await ctx.http
      .post('/auth/login')
      .set('Origin', 'https://evil.example')
      .send({ email: 'a@b.et', password: 'password-12345' })
      .expect(403);
    expect(res.body.error.code).toBe(ErrorCode.ORIGIN_REJECTED);
  });

  it('fails closed with 403 ACCESS_POLICY_MISSING on a route without an access policy', async () => {
    const res = await ctx.http.get('/test-unprotected').expect(403);
    expect(res.body.error.code).toBe(ErrorCode.ACCESS_POLICY_MISSING);
  });
});
