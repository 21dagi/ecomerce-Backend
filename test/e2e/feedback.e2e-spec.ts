import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ErrorCode } from '../../src/common/errors/error-codes.js';
import {
  auditLogs,
  customerFeedback,
  mediaFiles,
  storeSettings,
} from '../../src/database/schema/index.js';
import { MediaService } from '../../src/modules/media/media.service.js';
import { createTestApp, type TestAppContext } from './create-test-app.js';
import {
  createStaffUser,
  extractCookies,
  firstCookiePair,
  seedAccessControl,
} from './factories.js';

const ORIGIN = 'http://localhost:3001';
// The smallest valid PNG: one transparent pixel.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
const DAY = 24 * 3_600_000;

describe('Customer feedback (e2e)', () => {
  let ctx: TestAppContext;
  let admin: string;
  let customer: string;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  beforeEach(async () => {
    await ctx.resetState();
    await seedAccessControl(ctx.db);
    admin = await staff('SUPER_ADMIN');
    customer = await shopper('Hana Tesfaye');
  });

  afterAll(async () => {
    await ctx.close();
  });

  const get = (path: string, cookie = admin) =>
    ctx.http.get(path).set('Cookie', cookie);
  const post = (path: string, body: object, cookie = '') =>
    ctx.http.post(path).set('Origin', ORIGIN).set('Cookie', cookie).send(body);
  const patch = (id: string, body: object, cookie = admin) =>
    ctx.http
      .patch(`/admin/feedback/${id}`)
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send(body);

  async function shopper(fullName: string): Promise<string> {
    const res = await post('/auth/register', {
      fullName,
      email: `shopper.${randomUUID()}@gibe.et`,
      password: 'super-secure-password',
    }).expect(201);
    return Object.values(extractCookies(res.headers['set-cookie']))
      .map((item) => item.raw.split(';')[0])
      .join('; ');
  }

  async function staff(role: 'SUPER_ADMIN' | 'DISPATCH'): Promise<string> {
    const email = `${role.toLowerCase()}@gibe.et`;
    const password = 'staff-password-1234';
    await createStaffUser(ctx.db, ctx.env, { email, password, role });
    const res = await post('/admin/auth/login', { email, password }).expect(200);
    return firstCookiePair(res.headers['set-cookie']);
  }

  const feedback = (extra: object = {}) => ({
    rating: 4,
    topic: 'website',
    message: 'The search is quick.',
    ...extra,
  });

  async function photo(bytes: Buffer = PNG, cookie = customer) {
    const started = await post(
      '/me/feedback/photos',
      { mimeType: 'image/png', byteSize: bytes.length },
      cookie,
    ).expect(201);
    const put = await fetch(started.body.uploadUrl, {
      method: 'PUT',
      headers: started.body.headers,
      body: new Uint8Array(bytes),
    });
    expect(put.ok).toBe(true);
    return started.body.id as string;
  }

  it('takes feedback from visitors and customers, and shows it only to staff', async () => {
    const answer = await post(
      '/feedback',
      feedback({ phone: '0911 22 33 44', page: '/market/reset?token=secret#x' }),
    ).expect(201);
    expect(answer.body).toEqual({ received: true });
    await post(
      '/feedback',
      feedback({ rating: 1, topic: 'delivery', message: 'It came late.' }),
      customer,
    ).expect(201);

    const list = await get('/admin/feedback').expect(200);
    expect(list.body).toMatchObject({
      total: 2,
      averageRating: 2.5,
      counts: { all: 2, new: 2, in_progress: 0, resolved: 0 },
      items: [
        {
          rating: 1,
          topic: 'delivery',
          message: 'It came late.',
          customer: { name: 'Hana Tesfaye' },
          phone: null,
          status: 'new',
          hasPhoto: false,
        },
        {
          customer: null,
          phone: '+251911223344',
          // The token in the address is not kept.
          page: '/market/reset',
        },
      ],
    });

    await ctx.http.get('/admin/feedback').expect(401);
    await get('/admin/feedback', customer).expect(401);
    const dispatch = await staff('DISPATCH');
    await get('/admin/feedback', dispatch).expect(403);
    await patch(list.body.items[0].id, { status: 'resolved' }, dispatch).expect(
      403,
    );
    expect((await get('/admin/work', dispatch)).body.feedback).toBe(0);
    const limited = await get('/admin/dashboard', dispatch).expect(200);
    expect(limited.body.queue.feedback).toBeNull();
  });

  it('rejects wrong input and quietly drops what a bot sends', async () => {
    for (const wrong of [
      { rating: 0 },
      { rating: 6 },
      { rating: 4.5 },
      { topic: 'weather' },
      { message: '  ' },
      { message: 'x'.repeat(2001) },
      { phone: '12345' },
      { page: 'https://evil.example/' },
      { page: '//evil.example/' },
    ]) {
      await post('/feedback', feedback(wrong)).expect(400);
    }
    const bot = await post('/feedback', feedback({ website: 'spam.example' }));
    expect(bot.status).toBe(201);
    expect(bot.body).toEqual({ received: true });
    expect(await ctx.db.select().from(customerFeedback)).toHaveLength(0);
  });

  it('limits how much one visitor can send', async () => {
    for (let sent = 0; sent < 10; sent++) {
      await post('/feedback', feedback()).expect(201);
    }
    const blocked = await post('/feedback', feedback()).expect(429);
    expect(blocked.body.error.code).toBe(ErrorCode.RATE_LIMITED);
    // A signed-in customer behind the same address keeps their own limit.
    await post('/feedback', feedback(), customer).expect(201);
  });

  it('keeps photos private, checked, and tied to the customer who sent them', async () => {
    await post('/me/feedback/photos', {
      mimeType: 'image/png',
      byteSize: PNG.length,
    }).expect(401);
    await post(
      '/me/feedback/photos',
      { mimeType: 'application/pdf', byteSize: 20 },
      customer,
    ).expect(400);

    const id = await photo();
    await post('/feedback', feedback({ photoId: id })).expect(401);
    const stranger = await shopper('Someone Else');
    await post('/feedback', feedback({ photoId: id }), stranger).expect(404);
    const fake = await photo(Buffer.from('<script>alert(1)</script>'));
    await post('/feedback', feedback({ photoId: fake }), customer).expect(415);

    await post('/feedback', feedback({ photoId: id }), customer).expect(201);
    const [sent] = (await get('/admin/feedback').expect(200)).body.items;
    expect(sent.hasPhoto).toBe(true);
    await get(`/admin/feedback/${sent.id}/photo`, customer).expect(401);
    const link = await get(`/admin/feedback/${sent.id}/photo`).expect(200);
    const file = await fetch(link.body.url);
    expect(file.status).toBe(200);
    expect(Buffer.from(await file.arrayBuffer()).equals(PNG)).toBe(true);

    // The refused upload goes after a day. The one in use stays.
    const media = ctx.app.get(MediaService);
    await media.sweepUnusedUploads();
    expect(await ctx.db.select().from(mediaFiles)).toHaveLength(2);
    await media.sweepUnusedUploads(new Date(Date.now() + DAY + 60_000));
    expect(await ctx.db.select().from(mediaFiles)).toMatchObject([{ id }]);
  });

  it('lets staff work through feedback, find it, and see what is new', async () => {
    await post('/feedback', feedback({ message: '100% great', rating: 5 }));
    await post('/feedback', feedback({ phone: '0911223344', topic: 'payment' }));
    await post('/feedback', feedback({ rating: 2 }), customer);
    expect((await get('/admin/work')).body.feedback).toBe(3);
    const dashboard = await get('/admin/dashboard').expect(200);
    expect(dashboard.body.queue.feedback).toBe(3);

    const find = async (query: string) =>
      (await get(`/admin/feedback?${query}`).expect(200)).body;
    expect((await find('q=hana')).total).toBe(1);
    expect((await find('q=0911%2022')).total).toBe(1);
    expect((await find('q=100%25')).total).toBe(1);
    expect((await find('q=%25')).total).toBe(1);
    expect((await find('topic=payment')).total).toBe(1);
    expect((await find('rating=5')).averageRating).toBe(5);
    expect(await find('q=nothing')).toMatchObject({
      total: 0,
      averageRating: null,
    });
    const second = await find('pageSize=2&page=2');
    expect(second.items).toHaveLength(1);
    expect(second.total).toBe(3);

    const id = second.items[0].id as string;
    await patch(id, {}).expect(400);
    await patch(randomUUID(), { status: 'resolved' }).expect(404);
    const resolved = await patch(id, {
      status: 'resolved',
      note: 'Called back.',
    }).expect(200);
    expect(resolved.body.feedback).toMatchObject({
      status: 'resolved',
      note: 'Called back.',
      resolvedAt: expect.any(String),
      handledBy: expect.any(String),
    });
    // Saving the same thing again changes and logs nothing.
    await patch(id, { status: 'resolved' }).expect(200);
    const logs = await ctx.db.select().from(auditLogs);
    expect(logs.filter((log) => log.action === 'feedback.update')).toHaveLength(
      1,
    );
    expect(await find('status=resolved')).toMatchObject({
      total: 1,
      counts: { all: 3, new: 2, in_progress: 0, resolved: 1 },
    });
    expect((await get('/admin/work')).body.feedback).toBe(2);

    const reopened = await patch(id, { status: 'in_progress', note: '' });
    expect(reopened.body.feedback).toMatchObject({
      status: 'in_progress',
      note: '',
      resolvedAt: null,
    });
  });

  it('shows the store address, which staff can change or hide', async () => {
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
    const address = async () =>
      (await ctx.http.get('/settings').expect(200)).body.settings.storeAddress;
    const save = (storeAddress: string) =>
      ctx.http
        .patch('/admin/settings')
        .set('Origin', ORIGIN)
        .set('Cookie', admin)
        .send({ storeAddress });

    expect(await address()).toBe('Bole Dembel, Addis Ababa');
    await save('Dembel City Center, 4th floor').expect(200);
    expect(await address()).toBe('Dembel City Center, 4th floor');
    await save('').expect(200);
    expect(await address()).toBe('');
    await save('x'.repeat(201)).expect(400);
  });
});
