import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  auditLogs,
  customers,
  deliveryCompanies,
  drivers,
  driverVehicles,
  mediaFiles,
} from '../../src/database/schema/index.js';
import { seedVehicles } from '../../src/database/seed/vehicles.seed.js';
import { createTestApp, type TestAppContext } from './create-test-app.js';
import {
  createStaffUser,
  firstCookiePair,
  seedAccessControl,
} from './factories.js';

const ORIGIN = 'http://localhost:3001';
const PDF = Buffer.from('%PDF-1.4\n%%EOF\n');

type Role = 'SUPER_ADMIN' | 'DISPATCH' | 'FINANCE';
type VehicleType = {
  id: string;
  code: string;
  fields: string[];
  brands: { name: string; models: string[] }[];
  seats: number[];
};

describe('Drivers and delivery companies (e2e)', () => {
  let ctx: TestAppContext;
  let admin: string;
  let types: Map<string, VehicleType>;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  beforeEach(async () => {
    await ctx.resetState();
    await seedAccessControl(ctx.db);
    await ctx.db.transaction((tx) => seedVehicles(tx));
    admin = await signIn('SUPER_ADMIN');
    const options = await get('/admin/drivers/vehicle-options').expect(200);
    types = new Map(
      (options.body.types as VehicleType[]).map((type) => [type.code, type]),
    );
  });

  afterAll(async () => {
    await ctx.close();
  });

  async function signIn(role: Role): Promise<string> {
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

  const get = (path: string, cookie = admin) =>
    ctx.http.get(path).set('Cookie', cookie);
  const post = (path: string, body: object = {}, cookie = admin) =>
    ctx.http.post(path).set('Origin', ORIGIN).set('Cookie', cookie).send(body);
  const patch = (path: string, body: object, cookie = admin) =>
    ctx.http.patch(path).set('Origin', ORIGIN).set('Cookie', cookie).send(body);

  const typeId = (code: string) => types.get(code)!.id;

  function driverForm(phone: string, plate: string, extra: object = {}) {
    return {
      name: 'Abebe Kebede',
      phone,
      availableDays: [5, 1, 1],
      vehicle: {
        typeId: typeId('car'),
        brand: 'Toyota',
        model: 'Vitz',
        color: 'White',
        plate,
        seats: 5,
      },
      ...extra,
    };
  }

  /** What "Work with us" will write: a waiting application from a customer. */
  async function applyAs(input: {
    phone: string;
    plate: string;
    companyId?: string;
  }) {
    const [row] = await ctx.db
      .insert(drivers)
      .values({
        name: 'Applicant',
        phone: input.phone,
        availableDays: [1],
        companyId: input.companyId,
      })
      .returning();
    await ctx.db.insert(driverVehicles).values({
      driverId: row!.id,
      vehicleTypeId: typeId('motorcycle'),
      plate: input.plate,
    });
    return row!.id;
  }

  it('offers dropdown choices that depend on the vehicle type', async () => {
    const res = await get('/admin/drivers/vehicle-options').expect(200);
    expect(res.body.colors).toContain('White');
    expect(types.get('car')).toMatchObject({
      fields: ['brand', 'model', 'color', 'seats'],
      seats: [2, 4, 5, 7, 8],
    });
    const toyota = types
      .get('car')!
      .brands.find((row) => row.name === 'Toyota');
    expect(toyota!.models).toContain('Corolla');
    expect(types.get('bicycle')!.fields).toEqual(['color']);
  });

  it('adds a driver that is approved at once, and finds them again', async () => {
    const created = await post(
      '/admin/drivers',
      driverForm('0911 22 33 44', '3-a12345'),
    ).expect(201);
    expect(created.body.driver).toMatchObject({
      phone: '+251911223344',
      status: 'approved',
      source: 'staff',
      company: null,
      availableDays: [1, 5],
      missing: [],
      liveOrders: 0,
      vehicle: { typeCode: 'car', plate: '3-A12345', seats: 5 },
    });
    expect(created.body.stats).toMatchObject({ delivered: 0, accepted: 0 });

    for (const q of ['abebe', '0911223', '+251911', '3a123', '3 A12']) {
      const found = await get(
        `/admin/drivers?q=${encodeURIComponent(q)}`,
      ).expect(200);
      expect(found.body.total, q).toBe(1);
    }
    for (const filter of [
      'q=100%25',
      'day=2',
      'kind=company',
      'active=false',
    ]) {
      const none = await get(`/admin/drivers?${filter}`).expect(200);
      expect(none.body.total, filter).toBe(0);
    }
    const monday = await get('/admin/drivers?day=1&kind=self&active=true');
    expect(monday.body.items).toHaveLength(1);
  });

  it('refuses a phone or plate that another driver uses', async () => {
    await post('/admin/drivers', driverForm('0911000001', '3-A1')).expect(201);

    const phone = await post(
      '/admin/drivers',
      driverForm('+251911000001', '3-A2'),
    ).expect(409);
    expect(phone.body.error).toMatchObject({
      code: 'PHONE_IN_USE',
      details: [{ path: 'phone' }],
    });
    const plate = await post(
      '/admin/drivers',
      driverForm('0911000002', '3 a1'),
    ).expect(409);
    expect(plate.body.error).toMatchObject({
      code: 'PLATE_IN_USE',
      details: [{ path: 'vehicle.plate' }],
    });
    expect(await ctx.db.$count(drivers)).toBe(1);
  });

  it('asks only for what the vehicle type needs', async () => {
    const noPlate = await post(
      '/admin/drivers',
      driverForm('0911000001', ''),
    ).expect(400);
    expect(noPlate.body.error.details[0].path).toBe('vehicle.plate');

    const noName = await post('/admin/drivers', {
      ...driverForm('0911000001', '3-A1'),
      vehicle: { typeId: typeId('other'), plate: '3-A1' },
    }).expect(400);
    expect(noName.body.error.details[0].path).toBe('vehicle.customType');

    // Left over from "Car": a bicycle keeps only its color.
    const bicycle = await post('/admin/drivers', {
      ...driverForm('0911000001', '3-A1'),
      vehicle: {
        typeId: typeId('bicycle'),
        brand: 'Toyota',
        color: 'Purple',
        plate: '3-A1',
      },
    }).expect(201);
    expect(bicycle.body.driver.vehicle).toMatchObject({
      brand: null,
      plate: null,
      color: 'Purple',
    });

    await post('/admin/drivers', {
      ...driverForm('0911000002', '3-A2'),
      availableDays: [],
    }).expect(400);
    await post('/admin/drivers', driverForm('0111000002', '3-A2')).expect(400);
  });

  it('completes a driver from before drivers were registered', async () => {
    const [old] = await ctx.db
      .insert(drivers)
      .values({
        name: 'Gibe Express',
        phone: '+251922222333',
        vehicle: 'Van',
        status: 'approved',
      })
      .returning();
    const before = await get(`/admin/drivers/${old!.id}`).expect(200);
    expect(before.body.driver).toMatchObject({
      missing: ['vehicle', 'availableDays'],
      oldVehicle: 'Van',
    });

    const after = await patch(`/admin/drivers/${old!.id}`, {
      availableDays: [1, 2, 3],
      vehicle: { typeId: typeId('van'), plate: '3-B1', loadCapacityKg: 500 },
      active: false,
    }).expect(200);
    expect(after.body.driver).toMatchObject({
      name: 'Gibe Express',
      missing: [],
      active: false,
      vehicle: { typeCode: 'van', plate: '3-B1', loadCapacityKg: 500 },
    });
    const [audit] = await ctx.db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, 'driver.update'));
    expect(audit).toMatchObject({
      before: { active: true, plate: null },
      after: { active: false, plate: '3-B1' },
    });
  });

  it('saves a company with its drivers together, or not at all', async () => {
    const company = {
      name: 'Feres',
      phone: '6090',
      address: 'Bole, Addis Ababa',
      declaredDriverCount: 40,
    };
    const failed = await post('/admin/delivery-companies', {
      ...company,
      drivers: [
        driverForm('0911000001', '3-A1'),
        driverForm('0911000001', '3-A2'),
      ],
    }).expect(409);
    expect(failed.body.error.details[0].path).toBe('drivers.1.phone');
    expect(await ctx.db.$count(deliveryCompanies)).toBe(0);
    expect(await ctx.db.$count(drivers)).toBe(0);

    const created = await post('/admin/delivery-companies', {
      ...company,
      drivers: [
        driverForm('0911000001', '3-A1'),
        driverForm('0911000002', '3-A2'),
      ],
    }).expect(201);
    const id = created.body.company.id as string;
    expect(created.body.company).toMatchObject({
      status: 'approved',
      phone: '6090',
      driverCount: 2,
      pendingDriverCount: 0,
    });
    expect(created.body.drivers).toHaveLength(2);

    // More drivers than declared is fine, and other companies are not counted.
    await post(
      '/admin/drivers',
      driverForm('0911000003', '3-A3', { companyId: id }),
    ).expect(201);
    await post('/admin/delivery-companies', {
      ...company,
      name: 'Ride',
      phone: '0115551234',
    }).expect(201);
    const listed = await get('/admin/delivery-companies').expect(200);
    expect(
      listed.body.items.map((row: { name: string; driverCount: number }) => [
        row.name,
        row.driverCount,
      ]),
    ).toEqual([
      ['Feres', 3],
      ['Ride', 0],
    ]);
    await post('/admin/delivery-companies', {
      ...company,
      name: 'FERES',
    }).expect(409);

    const off = await patch(`/admin/delivery-companies/${id}`, {
      active: false,
    }).expect(200);
    expect(off.body.company.name).toBe('Feres');
    expect(off.body.drivers[0]).toMatchObject({
      active: true,
      companyActive: false,
    });
  });

  it('keeps waiting drivers out of the list until they are approved', async () => {
    const id = await applyAs({ phone: '+251911000001', plate: '3-A1' });
    expect((await get('/admin/drivers')).body.total).toBe(0);
    expect((await get('/admin/drivers?status=pending')).body.total).toBe(1);

    const approved = await post(`/admin/drivers/${id}/approve`).expect(200);
    expect(approved.body.driver.status).toBe('approved');
    await post(`/admin/drivers/${id}/approve`).expect(409);
    await post(`/admin/drivers/${id}/reject`, { reason: 'Too late' }).expect(
      409,
    );
  });

  it('frees the phone and plate of a rejected driver', async () => {
    const id = await applyAs({ phone: '+251911000001', plate: '3-A1' });
    await post(`/admin/drivers/${id}/reject`).expect(400);
    const rejected = await post(`/admin/drivers/${id}/reject`, {
      reason: 'The licence is not readable',
    }).expect(200);
    expect(rejected.body.driver).toMatchObject({
      status: 'rejected',
      rejectionReason: 'The licence is not readable',
    });

    // Correcting a rejected application must not take the plate again.
    await patch(`/admin/drivers/${id}`, {
      vehicle: { typeId: typeId('motorcycle'), plate: '3-A1' },
    }).expect(200);
    await post('/admin/drivers', driverForm('0911000001', '3-A1')).expect(201);
    const late = await post(`/admin/drivers/${id}/approve`).expect(409);
    expect(late.body.error.code).toBe('PHONE_IN_USE');
  });

  it('reviews a company together with its waiting drivers', async () => {
    const [customer] = await ctx.db
      .insert(customers)
      .values({ fullName: 'Owner', email: 'owner@gibe.et' })
      .returning();
    const apply = async (name: string) => {
      const [row] = await ctx.db
        .insert(deliveryCompanies)
        .values({ name, phone: '6090', address: 'Bole' })
        .returning();
      return row!.id;
    };
    const first = await apply('Feres');
    await ctx.db
      .update(deliveryCompanies)
      .set({ applicantCustomerId: customer!.id });
    const driver = await applyAs({
      phone: '+251911000001',
      plate: '3-A1',
      companyId: first,
    });
    const refused = await applyAs({
      phone: '+251911000002',
      plate: '3-A2',
      companyId: first,
    });

    await post(`/admin/drivers/${driver}/approve`).expect(409);
    await post(
      '/admin/drivers',
      driverForm('0911000009', '3-A9', { companyId: first }),
    ).expect(400);
    await post(`/admin/drivers/${refused}/reject`, {
      reason: 'Wrong plate',
    }).expect(200);

    const approved = await post(
      `/admin/delivery-companies/${first}/approve`,
    ).expect(200);
    expect(approved.body.company).toMatchObject({
      status: 'approved',
      source: 'application',
      driverCount: 1,
    });

    const second = await apply('Ride');
    const other = await applyAs({
      phone: '+251911000003',
      plate: '3-A3',
      companyId: second,
    });
    await post(`/admin/delivery-companies/${second}/reject`, {
      reason: 'No trade licence',
    }).expect(200);
    const row = await get(`/admin/drivers/${other}`).expect(200);
    expect(row.body.driver).toMatchObject({
      status: 'rejected',
      rejectionReason: 'No trade licence',
    });
  });

  it('keeps licences private, checks them, and deletes replaced ones', async () => {
    const upload = async (body: Buffer, mimeType = 'application/pdf') => {
      const started = await post('/admin/drivers/licences', {
        mimeType,
        byteSize: body.byteLength,
      }).expect(201);
      const put = await fetch(started.body.uploadUrl as string, {
        method: 'PUT',
        headers: started.body.headers as Record<string, string>,
        body: new Uint8Array(body),
      });
      expect(put.ok).toBe(true);
      return started.body.id as string;
    };

    const fake = await upload(Buffer.from('<script>alert(1)</script>'));
    await post(
      '/admin/drivers',
      driverForm('0911000001', '3-A1', { licenceId: fake }),
    ).expect(415);
    const missing = await post('/admin/drivers/licences', {
      mimeType: 'application/pdf',
      byteSize: 10,
    }).expect(201);
    await post(
      '/admin/drivers',
      driverForm('0911000001', '3-A1', { licenceId: missing.body.id }),
    ).expect(409);

    const first = await upload(PDF);
    const created = await post(
      '/admin/drivers',
      driverForm('0911000001', '3-A1', { licenceId: first }),
    ).expect(201);
    const id = created.body.driver.id as string;
    expect(created.body.driver.hasLicence).toBe(true);
    const link = await get(`/admin/drivers/${id}/licence`).expect(200);
    const file = await fetch(link.body.url as string);
    expect(file.headers.get('content-type')).toBe('application/pdf');
    expect(Buffer.from(await file.arrayBuffer())).toEqual(PDF);
    // Without the signature the file cannot be read.
    const open = await fetch((link.body.url as string).split('?')[0]!);
    expect(open.status).toBe(403);

    // Another staff member cannot attach a file they did not upload.
    const dispatch = await signIn('DISPATCH');
    const mine = await upload(PDF);
    await patch(`/admin/drivers/${id}`, { licenceId: mine }, dispatch).expect(
      404,
    );

    await patch(`/admin/drivers/${id}`, { licenceId: mine }).expect(200);
    expect(await ctx.db.$count(mediaFiles, eq(mediaFiles.id, first))).toBe(0);
    expect((await fetch(link.body.url as string)).status).toBe(404);

    await patch(`/admin/drivers/${id}`, { licenceId: null }).expect(200);
    await get(`/admin/drivers/${id}/licence`).expect(404);
  });

  it('lets dispatch manage drivers but not approve, and finance do neither', async () => {
    const id = await applyAs({ phone: '+251911000001', plate: '3-A1' });
    const dispatch = await signIn('DISPATCH');
    await get('/admin/drivers', dispatch).expect(200);
    await post(
      '/admin/drivers',
      driverForm('0911000002', '3-A2'),
      dispatch,
    ).expect(201);
    await post(`/admin/drivers/${id}/approve`, {}, dispatch).expect(403);
    await post(
      `/admin/drivers/${id}/reject`,
      { reason: 'No reason' },
      dispatch,
    ).expect(403);

    const finance = await signIn('FINANCE');
    await get('/admin/drivers', finance).expect(403);
    await get('/admin/delivery-companies', finance).expect(403);
    await ctx.http.get('/admin/drivers').expect(401);
  });

  it('saves one of two drivers added with the same phone at once', async () => {
    const results = await Promise.all([
      post('/admin/drivers', driverForm('0911000001', '3-A1')),
      post('/admin/drivers', driverForm('0911000001', '3-A2')),
    ]);
    expect(results.map((res) => res.status).sort()).toEqual([201, 409]);
  });
});
