import { randomUUID } from 'node:crypto';
import type { Queue } from 'bullmq';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  drivers,
  driverVehicles,
  mediaFiles,
  smsMessages,
} from '../../src/database/schema/index.js';
import { seedVehicles } from '../../src/database/seed/vehicles.seed.js';
import { NotificationsService } from '../../src/modules/notifications/notifications.service.js';
import { OutboxDrainService } from '../../src/modules/notifications/outbox.drain.service.js';
import { SmsService } from '../../src/modules/notifications/sms.service.js';
import { createTestApp, type TestAppContext } from './create-test-app.js';
import {
  createStaffUser,
  extractCookies,
  firstCookiePair,
  seedAccessControl,
} from './factories.js';

const ORIGIN = 'http://localhost:3001';
const MINE = '/me/driver-application';
const PDF = Buffer.from('%PDF-1.4\n%%EOF\n');

type JobCall = { name: string; data: Record<string, unknown> };

describe('Work with us (e2e)', () => {
  let ctx: TestAppContext;
  let admin: string;
  let customer: string;
  let types: Map<string, string>;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  beforeEach(async () => {
    await ctx.resetState();
    await seedAccessControl(ctx.db);
    await ctx.db.transaction((tx) => seedVehicles(tx));
    admin = await staff('SUPER_ADMIN');
    customer = await shopper();
    const options = await get(`${MINE}/vehicle-options`).expect(200);
    types = new Map(
      (options.body.types as { id: string; code: string }[]).map((type) => [
        type.code,
        type.id,
      ]),
    );
  });

  afterAll(async () => {
    await ctx.close();
  });

  const get = (path: string, cookie = customer) =>
    ctx.http.get(path).set('Cookie', cookie);
  const post = (path: string, body: object = {}, cookie = customer) =>
    ctx.http.post(path).set('Origin', ORIGIN).set('Cookie', cookie).send(body);
  const withdraw = () =>
    ctx.http.delete(MINE).set('Origin', ORIGIN).set('Cookie', customer);

  async function shopper(): Promise<string> {
    const registered = await ctx.http
      .post('/auth/register')
      .set('Origin', ORIGIN)
      .send({
        fullName: 'Hana Tesfaye',
        email: `shopper.${randomUUID()}@gibe.et`,
        password: 'super-secure-password',
      })
      .expect(201);
    return Object.values(extractCookies(registered.headers['set-cookie']))
      .map((item) => item.raw.split(';')[0])
      .join('; ');
  }

  async function staff(role: 'SUPER_ADMIN' | 'DISPATCH'): Promise<string> {
    const email = `${role.toLowerCase()}@gibe.et`;
    const password = 'staff-password-1234';
    await createStaffUser(ctx.db, ctx.env, { email, password, role });
    const res = await ctx.http
      .post('/admin/auth/login')
      .set('Origin', ORIGIN)
      .send({ email, password })
      .expect(200);
    return firstCookiePair(res.headers['set-cookie']);
  }

  const driver = (phone: string, plate: string, extra: object = {}) => ({
    name: 'Abebe Kebede',
    phone,
    availableDays: [1, 2],
    vehicle: { typeId: types.get('motorcycle'), plate },
    ...extra,
  });
  const self = (phone: string, plate: string, extra: object = {}) => ({
    kind: 'self',
    ...driver(phone, plate, extra),
  });
  const company = (list: object[], extra: object = {}) => ({
    kind: 'company',
    name: 'Feres',
    phone: '6090',
    address: 'Bole',
    drivers: list,
    ...extra,
  });

  async function pendingId(): Promise<string> {
    const list = await get('/admin/drivers?status=pending', admin).expect(200);
    return list.body.items[0].id;
  }

  /** What the worker does with the events: notices are saved, jobs returned. */
  async function drain(): Promise<JobCall[]> {
    const jobs: JobCall[] = [];
    const queue = {
      add: async (name: string, data: Record<string, unknown>) =>
        void jobs.push({ name, data }),
    } as unknown as Queue;
    const notifications = new NotificationsService(ctx.db);
    await new OutboxDrainService(ctx.db, queue, notifications).drain();
    return jobs;
  }

  it('needs a signed-in customer', async () => {
    await ctx.http.get(MINE).expect(401);
    await get(MINE, admin).expect(401);
    await post(MINE, self('0911000001', '3-A1'), admin).expect(401);
    expect((await get(MINE).expect(200)).body).toEqual({ application: null });
  });

  it('waits for approval, and stays out of the driver list until then', async () => {
    const sent = await post(
      MINE,
      // Fields an applicant may not decide are ignored.
      self('0911000001', '3-a1', {
        status: 'approved',
        note: 'Trust me',
        companyId: randomUUID(),
      }),
    ).expect(201);
    expect(sent.body.application).toMatchObject({
      kind: 'self',
      status: 'pending',
      company: null,
      drivers: [{ phone: '+251911000001', vehicle: { plate: '3-A1' } }],
    });
    expect((await get('/admin/drivers', admin)).body.total).toBe(0);
    expect((await get('/admin/work', admin)).body.applications).toBe(1);

    const id = await pendingId();
    const seen = await get(`/admin/drivers/${id}`, admin).expect(200);
    expect(seen.body.driver).toMatchObject({
      source: 'application',
      applicant: { name: 'Hana Tesfaye' },
      note: null,
    });

    const dispatch = await staff('DISPATCH');
    expect((await get('/admin/work', dispatch)).body.applications).toBe(0);
    await post(`/admin/drivers/${id}/approve`, {}, dispatch).expect(403);

    await post(`/admin/drivers/${id}/approve`, {}, admin).expect(200);
    expect((await get(MINE)).body.application.status).toBe('approved');
    expect((await get('/admin/drivers', admin)).body.total).toBe(1);
    expect((await get('/admin/work', admin)).body.applications).toBe(0);
    await withdraw().expect(409);
  });

  it('takes one application at a time, even when sent twice at once', async () => {
    const [a, b] = await Promise.all([
      post(MINE, self('0911000001', '3-A1')),
      post(MINE, company([driver('0911000002', '3-A2')])),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect(await ctx.db.select().from(drivers)).toHaveLength(1);
  });

  it('lets a rejected applicant correct it and apply again', async () => {
    await post(MINE, self('0911000001', '3-A1')).expect(201);
    const old = await pendingId();
    await post(
      `/admin/drivers/${old}/reject`,
      { reason: 'The plate is wrong' },
      admin,
    ).expect(200);
    expect((await get(MINE)).body.application).toMatchObject({
      status: 'rejected',
      rejectionReason: 'The plate is wrong',
    });

    const again = await post(MINE, self('0911000001', '3-A9')).expect(201);
    expect(again.body.application).toMatchObject({
      status: 'pending',
      rejectionReason: null,
      drivers: [{ vehicle: { plate: '3-A9' } }],
    });
    const rejected = await get('/admin/drivers?status=rejected', admin);
    expect(rejected.body.total).toBe(1);
    // The old one must not come back next to the corrected one.
    await post(`/admin/drivers/${old}/approve`, {}, admin).expect(409);
  });

  it('names the field when a phone is taken', async () => {
    await post('/admin/drivers', driver('0911000001', '3-A1'), admin).expect(
      201,
    );
    const alone = await post(MINE, self('0911000001', '3-A2')).expect(409);
    expect(alone.body.error.details[0].path).toBe('phone');
    const inCompany = await post(
      MINE,
      company([driver('0911000002', '3-A2'), driver('0911000001', '3-A3')]),
    ).expect(409);
    expect(inCompany.body.error.details[0].path).toBe('drivers.1.phone');
    expect((await get(MINE)).body.application).toBeNull();
  });

  it('reviews a company with its drivers as one application', async () => {
    await post(
      MINE,
      company([driver('0911000001', '3-A1'), driver('0911000002', '3-A2')]),
    ).expect(201);
    // Its drivers are not listed one by one.
    const waiting = await get('/admin/drivers?status=pending', admin);
    expect(waiting.body.total).toBe(0);
    const list = await get('/admin/delivery-companies?status=pending', admin);
    expect(list.body.items).toMatchObject([
      {
        name: 'Feres',
        pendingDriverCount: 2,
        applicant: { name: 'Hana Tesfaye' },
      },
    ]);
    expect((await get('/admin/work', admin)).body.applications).toBe(1);

    const id = list.body.items[0].id;
    const detail = await get(`/admin/delivery-companies/${id}`, admin);
    const refused = detail.body.drivers.find(
      (row: { phone: string }) => row.phone === '+251911000002',
    );
    await post(
      `/admin/drivers/${refused.id}/reject`,
      { reason: 'No licence' },
      admin,
    ).expect(200);
    await post(`/admin/delivery-companies/${id}/approve`, {}, admin).expect(
      200,
    );

    const mine = await get(MINE).expect(200);
    expect(mine.body.application).toMatchObject({
      kind: 'company',
      status: 'approved',
      company: { name: 'Feres', phone: '6090' },
    });
    expect(
      mine.body.application.drivers
        .map((row: { status: string }) => row.status)
        .sort(),
    ).toEqual(['approved', 'rejected']);

    // One message about the company, none about the driver refused on the way.
    const jobs = await drain();
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({
      name: 'sms.application',
      data: { approved: true, phone: '6090' },
    });
  });

  it('tells staff about a new application and the customer about the answer', async () => {
    await post(MINE, self('0911000001', '3-A1')).expect(201);
    await post(
      `/admin/drivers/${await pendingId()}/reject`,
      { reason: 'No licence' },
      admin,
    ).expect(200);
    const jobs = await drain();

    const staffNotices = await get('/admin/notifications', admin).expect(200);
    expect(staffNotices.body.items).toMatchObject([
      {
        kind: 'driver',
        title: 'New driver application',
        href: '/admin/drivers/applications',
      },
    ]);
    const notices = await get('/me/notifications').expect(200);
    expect(notices.body.items).toMatchObject([
      { body: 'Abebe Kebede: No licence', href: '/market/work-with-us/driver' },
    ]);

    await ctx.app.get(SmsService).sendApplicationResult(
      jobs[0]!.data as Parameters<SmsService['sendApplicationResult']>[0],
      { messageId: String(jobs[0]!.data.messageId), lastAttempt: true },
    );
    expect(await ctx.db.select().from(smsMessages)).toMatchObject([
      {
        phone: '+251911000001',
        templateKind: 'application_rejected',
        providerStatus: 'test',
      },
    ]);
  });

  it('withdraws a waiting application together with its licence', async () => {
    const upload = await post(`${MINE}/licences`, {
      mimeType: 'application/pdf',
      byteSize: PDF.length,
    }).expect(201);
    const put = await fetch(upload.body.uploadUrl, {
      method: 'PUT',
      headers: upload.body.headers,
      body: PDF,
    });
    expect(put.ok).toBe(true);

    // Someone else's upload cannot be attached.
    const stranger = await shopper();
    await post(
      MINE,
      self('0911000005', '3-A5', { licenceId: upload.body.id }),
      stranger,
    ).expect(404);

    const sent = await post(
      MINE,
      self('0911000001', '3-A1', { licenceId: upload.body.id }),
    ).expect(201);
    expect(sent.body.application.drivers[0].hasLicence).toBe(true);
    expect((await withdraw().expect(200)).body).toEqual({ application: null });
    expect(await ctx.db.select().from(drivers)).toHaveLength(0);
    expect(await ctx.db.select().from(driverVehicles)).toHaveLength(0);
    expect(await ctx.db.select().from(mediaFiles)).toHaveLength(0);
    await withdraw().expect(404);
    await post(MINE, self('0911000001', '3-A1')).expect(201);
  });
});
