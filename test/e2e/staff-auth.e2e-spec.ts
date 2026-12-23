import { Controller, Get } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ErrorCode } from '../../src/common/errors/error-codes.js';
import { sessions, staffUsers } from '../../src/database/schema/index.js';
import { StaffAuth } from '../../src/modules/identity/access/access.decorators.js';
import { createTestApp, type TestAppContext } from './create-test-app.js';
import {
  createStaffUser,
  firstCookiePair,
  seedAccessControl,
} from './factories.js';

const ORIGIN = 'http://localhost:3001';

@Controller('test-staff-probe')
class StaffProbeController {
  @Get('finance-only')
  @StaffAuth('payments.approve')
  financeOnly() {
    return { ok: true };
  }
}

describe('Staff Auth (e2e)', () => {
  let ctx: TestAppContext;

  beforeAll(async () => {
    ctx = await createTestApp({ controllers: [StaffProbeController] });
  });

  beforeEach(async () => {
    await ctx.resetState();
    await seedAccessControl(ctx.db);
  });

  afterAll(async () => {
    await ctx.close();
  });

  it('logs in seeded SUPER_ADMIN, serves /admin/auth/me and /permissions, and revokes on disable', async () => {
    const admin = await createStaffUser(ctx.db, ctx.env, {
      email: 'admin@gibe.et',
      password: 'admin-password-1234',
      fullName: 'Gibe Admin',
      role: 'SUPER_ADMIN',
    });

    const loginRes = await ctx.http
      .post('/admin/auth/login')
      .set('Origin', ORIGIN)
      .send({ email: 'admin@gibe.et', password: 'admin-password-1234' })
      .expect(200);

    expect(loginRes.body.staff).toMatchObject({
      id: admin.id,
      email: 'admin@gibe.et',
      role: 'SUPER_ADMIN',
    });
    expect(loginRes.body.permissions).toContain('payments.approve');
    expect(loginRes.body.permissions).toContain('staff.manage');

    const cookiePair = firstCookiePair(loginRes.headers['set-cookie']);

    const meRes = await ctx.http
      .get('/admin/auth/me')
      .set('Cookie', cookiePair)
      .expect(200);
    expect(meRes.body.staff.id).toBe(admin.id);

    const permsRes = await ctx.http
      .get('/admin/auth/permissions')
      .set('Cookie', cookiePair)
      .expect(200);
    expect(permsRes.body.permissions).toContain('products.write');

    // Disable staff in DB -> next request fails immediately with 401 STAFF_DISABLED and revokes sessions.
    await ctx.db
      .update(staffUsers)
      .set({ isActive: false })
      .where(eq(staffUsers.id, admin.id));

    const disabledRes = await ctx.http
      .get('/admin/auth/me')
      .set('Cookie', cookiePair)
      .expect(401);
    expect(disabledRes.body.error.code).toBe(ErrorCode.STAFF_DISABLED);

    const remainingSessions = await ctx.db.select().from(sessions);
    expect(remainingSessions).toHaveLength(0);
  });

  it('returns 403 FORBIDDEN for CATALOG staff hitting a FINANCE-only permission route', async () => {
    await createStaffUser(ctx.db, ctx.env, {
      email: 'catalog@gibe.et',
      password: 'catalog-password-1234',
      role: 'CATALOG',
    });

    const loginRes = await ctx.http
      .post('/admin/auth/login')
      .set('Origin', ORIGIN)
      .send({ email: 'catalog@gibe.et', password: 'catalog-password-1234' })
      .expect(200);

    const cookiePair = firstCookiePair(loginRes.headers['set-cookie']);

    const forbidden = await ctx.http
      .get('/test-staff-probe/finance-only')
      .set('Cookie', cookiePair)
      .expect(403);
    expect(forbidden.body.error.code).toBe(ErrorCode.FORBIDDEN);
  });
});
