import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  heroAds,
  notifications,
  storeSettings,
} from '../../src/database/schema/index.js';
import { createTestApp, type TestAppContext } from './create-test-app.js';
import {
  createStaffUser,
  firstCookiePair,
  seedAccessControl,
} from './factories.js';

const ORIGIN = 'http://localhost:3001';

describe('Phase 6 store APIs (e2e)', () => {
  let ctx: TestAppContext;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  beforeEach(async () => {
    await ctx.resetState();
    await seedAccessControl(ctx.db);
    await ctx.db.insert(storeSettings).values({
      storeName: 'Gibe-market',
      supportEmail: 'support@gibe.et',
      supportPhone: '+251911000000',
      pickupNote: 'Sidist Kilo pickup desk',
      smsProvider: 'AfroMessage',
      orderSms: 'Order {order}',
      paymentSms: 'Paid {order}',
      dispatchSms: 'Dispatch {order}',
    });
  });

  afterAll(async () => {
    await ctx.close();
  });

  async function staffCookie() {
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

  it('serves public settings, quotes, warranty misses and live hero ads', async () => {
    await ctx.db.insert(heroAds).values({
      name: 'Business laptops',
      kicker: 'Laptops',
      headline: 'Work starts here',
      body: 'Browse laptops',
      buttonLabel: 'Shop',
      href: '/market',
      imageUrl: '/images/categories/laptops.png',
      status: 'live',
      sortOrder: 1,
    });

    const settings = await ctx.http.get('/settings').expect(200);
    expect(settings.body.settings.storeName).toBe('Gibe-market');

    const ads = await ctx.http.get('/ads/hero').expect(200);
    expect(ads.body.items).toHaveLength(1);
    expect(ads.body.items[0].name).toBe('Business laptops');

    const quote = await ctx.http
      .post('/quotes')
      .set('Origin', ORIGIN)
      .send({
        company: 'Addis Office',
        contactName: 'Hanna',
        phone: '0911234567',
        email: 'hanna@gibe.et',
        need: 'Ten laptops for a new office.',
      })
      .expect(201);
    expect(quote.body.quote.phone).toBe('+251911234567');

    await ctx.http.get('/warranty/NO-SUCH-SERIAL').expect(404);
  });

  it('lets a super admin read dashboard, customers, reviews, staff and settings', async () => {
    const cookie = await staffCookie();

    const dashboard = await ctx.http
      .get('/admin/dashboard')
      .set('Cookie', cookie)
      .expect(200);
    expect(dashboard.body.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    await ctx.http.get('/admin/customers').set('Cookie', cookie).expect(200);
    await ctx.http.get('/admin/reviews').set('Cookie', cookie).expect(200);
    await ctx.http.get('/admin/staff').set('Cookie', cookie).expect(200);
    await ctx.http.get('/admin/settings').set('Cookie', cookie).expect(200);
    await ctx.http.get('/admin/ads').set('Cookie', cookie).expect(200);
    await ctx.http.get('/admin/discounts').set('Cookie', cookie).expect(200);
    await ctx.http
      .get('/admin/reports/overview')
      .set('Cookie', cookie)
      .expect(200);
    await ctx.http.get('/admin/activity').set('Cookie', cookie).expect(200);

    const csv = await ctx.http
      .get('/admin/orders/export')
      .set('Cookie', cookie)
      .expect(200);
    expect(String(csv.text)).toContain('Order,Date,Status');
  });

  it('keeps staff and customer notification inboxes separate', async () => {
    const staffSession = await staffCookie();
    const register = await ctx.http
      .post('/auth/register')
      .set('Origin', ORIGIN)
      .send({
        fullName: 'Notify Shopper',
        email: 'notify.shopper@gibe.et',
        password: 'customer-password-123',
      })
      .expect(201);
    const customerCookie = firstCookiePair(register.headers['set-cookie']);
    const customerId = register.body.customer.id as string;

    await ctx.db.insert(notifications).values([
      {
        audience: 'customer',
        userId: customerId,
        kind: 'order',
        title: 'Order received',
        body: 'GIBE-2026-1',
        href: '/market/track?order=GIBE-2026-1',
      },
      {
        audience: 'staff',
        kind: 'payment',
        title: 'Payment ready to confirm',
        body: 'GIBE-2026-1',
        href: '/admin/orders/payments',
      },
    ]);

    await ctx.http.get('/me/notifications').expect(401);
    await ctx.http.get('/admin/notifications').expect(401);
    await ctx.http
      .get('/admin/notifications')
      .set('Cookie', customerCookie)
      .expect(401);
    await ctx.http
      .get('/me/notifications')
      .set('Cookie', staffSession)
      .expect(401);

    const customerList = await ctx.http
      .get('/me/notifications')
      .set('Cookie', customerCookie)
      .expect(200);
    expect(customerList.body.items).toHaveLength(1);
    expect(customerList.body.items[0]).toMatchObject({
      title: 'Order received',
      body: 'GIBE-2026-1',
      read: false,
    });

    const staffList = await ctx.http
      .get('/admin/notifications')
      .set('Cookie', staffSession)
      .expect(200);
    expect(
      staffList.body.items.some(
        (item: { title: string }) => item.title === 'Payment ready to confirm',
      ),
    ).toBe(true);
    expect(
      staffList.body.items.some(
        (item: { title: string }) => item.title === 'Order received',
      ),
    ).toBe(false);

    const marked = await ctx.http
      .post(`/me/notifications/${customerList.body.items[0].id}/read`)
      .set('Origin', ORIGIN)
      .set('Cookie', customerCookie)
      .expect(201);
    expect(marked.body.items[0].read).toBe(true);
  });
});
