import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { isUniqueViolation } from '../../src/common/errors/postgres-error.js';
import {
  customers,
  deliveryCompanies,
  deliveryRequestOrders,
  deliveryRequests,
  deliveryZones,
  drivers,
  driverVehicles,
  orders,
  staffUsers,
  vehicleOptions,
  vehicleTypes,
} from '../../src/database/schema/index.js';
import { seedRolesAndPermissions } from '../../src/database/seed/roles.seed.js';
import { VEHICLE_TYPES } from '../../src/database/seed/vehicle-data.js';
import { seedVehicles } from '../../src/database/seed/vehicles.seed.js';
import { createTestApp, type TestAppContext } from './create-test-app.js';

describe('Drivers and delivery requests schema (e2e)', () => {
  let ctx: TestAppContext;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  beforeEach(async () => {
    await ctx.resetState();
  });

  afterAll(async () => {
    await ctx.close();
  });

  async function addDriver(
    phone: string,
    values: Partial<typeof drivers.$inferInsert> = {},
  ) {
    const [row] = await ctx.db
      .insert(drivers)
      .values({ name: 'Abebe', phone, status: 'approved', ...values })
      .returning();
    return row!;
  }

  async function expectDuplicate(save: Promise<unknown>, constraint: string) {
    const error = await save.then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(isUniqueViolation(error, constraint)).toBe(true);
  }

  it('starts drivers as pending, so nobody is assignable by accident', async () => {
    const [row] = await ctx.db
      .insert(drivers)
      .values({ name: 'Abebe', phone: '+251911000001' })
      .returning();
    expect(row).toMatchObject({ status: 'pending', availableDays: [] });
  });

  it('keeps a phone unique until its driver is rejected', async () => {
    const phone = '+251911000001';
    await addDriver(phone, { status: 'rejected', rejectionReason: 'Blurry' });
    await addDriver(phone);
    await expectDuplicate(addDriver(phone), 'drivers_phone_key');
  });

  it('accepts weekdays 1 to 7 only, and needs a reason to reject', async () => {
    const row = await addDriver('+251911000001', { availableDays: [1, 7] });
    expect(row.availableDays).toEqual([1, 7]);
    await expect(
      addDriver('+251911000002', { availableDays: [0] }),
    ).rejects.toThrow();
    await expect(
      addDriver('+251911000003', { availableDays: [8] }),
    ).rejects.toThrow();
    await expect(
      addDriver('+251911000004', { status: 'rejected' }),
    ).rejects.toThrow();
  });

  it('allows one self application per customer and many company drivers', async () => {
    const [customer] = await ctx.db
      .insert(customers)
      .values({ fullName: 'Applicant', email: 'driver@gibe.et' })
      .returning();
    const applicantCustomerId = customer!.id;
    await addDriver('+251911000001', { applicantCustomerId });
    await expectDuplicate(
      addDriver('+251911000002', { applicantCustomerId }),
      'drivers_self_applicant_key',
    );

    const [company] = await ctx.db
      .insert(deliveryCompanies)
      .values({ name: 'Feres', phone: '+251911000009', address: 'Bole' })
      .returning();
    const companyId = company!.id;
    await addDriver('+251911000003', { applicantCustomerId, companyId });
    await addDriver('+251911000004', { applicantCustomerId, companyId });
    await expectDuplicate(
      ctx.db
        .insert(deliveryCompanies)
        .values({ name: 'FERES', phone: '+251911000008', address: 'Arada' }),
      'delivery_companies_name_key',
    );
  });

  it('treats differently written plates as one, and frees released plates', async () => {
    await ctx.db.transaction((tx) => seedVehicles(tx));
    const [type] = await ctx.db.select().from(vehicleTypes).limit(1);
    const first = await addDriver('+251911000001');
    const second = await addDriver('+251911000002');
    const save = (driverId: string, plate: string | null) =>
      ctx.db
        .insert(driverVehicles)
        .values({ driverId, vehicleTypeId: type!.id, plate });

    await save(first.id, '3-A12345');
    await expectDuplicate(
      save(second.id, '3 a12345'),
      'driver_vehicles_plate_key',
    );
    await ctx.db.update(driverVehicles).set({ plateReserved: false });
    await save(second.id, '3 a12345');

    // Bicycles have no plate, and any number of them may exist.
    const third = await addDriver('+251911000003');
    const fourth = await addDriver('+251911000004');
    await save(third.id, null);
    await save(fourth.id, null);
  });

  it('seeds vehicle choices once and keeps staff changes', async () => {
    const first = await ctx.db.transaction((tx) => seedVehicles(tx));
    expect(first.typesAdded).toBe(VEHICLE_TYPES.length);
    expect(first.optionsAdded).toBeGreaterThan(0);
    await ctx.db.update(vehicleOptions).set({ active: false });

    const second = await ctx.db.transaction((tx) => seedVehicles(tx));
    expect(second).toEqual({ typesAdded: 0, optionsAdded: 0 });

    const rows = await ctx.db.query.vehicleTypes.findMany({
      with: { options: true },
    });
    expect(rows.flatMap((row) => row.options).every((row) => !row.active)).toBe(
      true,
    );
    // Every dropdown a type shows has choices (colors are shared by all types).
    for (const row of rows) {
      for (const field of row.fields) {
        if (field === 'color') continue;
        expect(
          row.options.some((option) => option.field === field),
          `${row.code}.${field}`,
        ).toBe(true);
      }
    }
  });

  it('lets only one request at a time hold an order', async () => {
    await ctx.db.transaction((tx) => seedRolesAndPermissions(tx));
    const [staff] = await ctx.db
      .insert(staffUsers)
      .values({
        email: 'dispatch@gibe.et',
        fullName: 'Dispatcher',
        passwordHash: 'x',
        role: 'SUPER_ADMIN',
      })
      .returning();
    const [zone] = await ctx.db
      .insert(deliveryZones)
      .values({ name: 'Bole', region: 'Addis Ababa', feeEtb: '100.00' })
      .returning();
    const [order] = await ctx.db
      .insert(orders)
      .values({
        orderNumber: 'GIBE-2026-1001',
        customerName: 'Sara',
        phone: '+251911223344',
        zoneId: zone!.id,
        deliveryZoneName: zone!.name,
        deliveryRegion: zone!.region,
        deliveryAddress: 'Bole Medhanialem',
        fulfillmentType: 'Delivery',
        subtotalEtb: '1000.00',
        deliveryFeeEtb: '100.00',
        totalEtb: '1100.00',
        paymentMethod: 'CHAPA',
      })
      .returning();
    const driver = await addDriver('+251911000001');
    const request = async (tokenHash: string) => {
      const [row] = await ctx.db
        .insert(deliveryRequests)
        .values({
          driverId: driver.id,
          driverName: driver.name,
          driverPhone: driver.phone,
          deliveryDate: '2026-12-29',
          tokenHash,
          expiresAt: new Date(Date.now() + 3_600_000),
          staffUserId: staff!.id,
        })
        .returning();
      return row!;
    };
    const hold = (requestId: string) =>
      ctx.db
        .insert(deliveryRequestOrders)
        .values({ requestId, orderId: order!.id });

    const first = await request('hash-1');
    const second = await request('hash-2');
    expect(first.status).toBe('waiting');
    await hold(first.id);
    await expectDuplicate(
      hold(second.id),
      'delivery_request_orders_one_current_per_order',
    );
    await ctx.db.update(deliveryRequestOrders).set({ isCurrent: false });
    await hold(second.id);

    // An answer always records when it came.
    await expect(
      ctx.db.update(deliveryRequests).set({ status: 'accepted' }),
    ).rejects.toThrow();
  });
});
