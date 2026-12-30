import { hashPassword } from '../../src/common/crypto/password-hash.js';
import type { PasswordHashEnv } from '../../src/config/env.schema.js';
import type { Database } from '../../src/database/database.client.js';
import {
  deliveryOrigins,
  drivers,
  driverVehicles,
  placeDistances,
  places,
  staffUsers,
  vehicleTypes,
} from '../../src/database/schema/index.js';
import { seedRolesAndPermissions } from '../../src/database/seed/roles.seed.js';
import { seedVehicles } from '../../src/database/seed/vehicles.seed.js';
import { placeSearchText } from '../../src/modules/locations/place-text.js';

export async function seedAccessControl(db: Database): Promise<void> {
  await db.transaction(async (tx) => {
    await seedRolesAndPermissions(tx);
  });
}

export async function createStaffUser(
  db: Database,
  env: PasswordHashEnv,
  input: {
    email: string;
    password: string;
    fullName?: string;
    role?: typeof staffUsers.$inferInsert.role;
    isActive?: boolean;
  },
): Promise<{ id: string; email: string; role: string }> {
  const passwordHash = await hashPassword(input.password, env);
  const email = input.email.trim().toLowerCase();
  const role: typeof staffUsers.$inferInsert.role = input.role ?? 'SUPER_ADMIN';
  const [created] = await db
    .insert(staffUsers)
    .values({
      fullName: input.fullName ?? 'Test Staff',
      email,
      passwordHash,
      role,
      isActive: input.isActive ?? true,
    })
    .returning({
      id: staffUsers.id,
      email: staffUsers.email,
      role: staffUsers.role,
    });
  return created!;
}

export function extractCookies(
  setCookieHeader: string | string[] | undefined,
): Record<string, { raw: string; attributes: string }> {
  const list = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  const result: Record<string, { raw: string; attributes: string }> = {};
  for (const entry of list) {
    const [nameValue, ...attrs] = entry.split(';');
    if (!nameValue) continue;
    const eq = nameValue.indexOf('=');
    if (eq <= 0) continue;
    const name = nameValue.slice(0, eq).trim();
    result[name] = {
      raw: entry,
      attributes: attrs.map((a) => a.trim()).join('; '),
    };
  }
  return result;
}

export function firstCookiePair(
  setCookieHeader: string | string[] | undefined,
): string {
  const first = Array.isArray(setCookieHeader)
    ? setCookieHeader[0]
    : setCookieHeader;
  return (first ?? '').split(';')[0]!;
}

/** An approved driver with a vehicle, free every day. */
export async function createDriver(
  db: Database,
  over: Partial<typeof drivers.$inferInsert> = {},
): Promise<string> {
  await db.transaction((tx) => seedVehicles(tx));
  const [type] = await db.select().from(vehicleTypes).limit(1);
  const [driver] = await db
    .insert(drivers)
    .values({
      name: 'Night Rider',
      phone: '+251911111222',
      status: 'approved',
      availableDays: [1, 2, 3, 4, 5, 6, 7],
      ...over,
    })
    .returning();
  await db.insert(driverVehicles).values({
    driverId: driver!.id,
    vehicleTypeId: type!.id,
    plate: '3-A1',
  });
  return driver!.id;
}

/** A place to deliver to. With the starting prices, 9.2 km costs 250 birr. */
export async function addPlace(
  db: Database,
  {
    meters = 9_200,
    ...over
  }: Partial<typeof places.$inferInsert> & {
    meters?: number;
  } = {},
): Promise<string> {
  await db
    .insert(deliveryOrigins)
    .values({
      name: 'Bole Dembel',
      lat: 9.0054,
      lng: 38.7672,
      status: 'active',
    })
    .onConflictDoNothing();
  const [origin] = await db.select().from(deliveryOrigins);
  const name = over.name ?? 'Bole';
  const [place] = await db
    .insert(places)
    .values({
      name,
      kind: 'area',
      lat: 8.99,
      lng: 38.79,
      searchText: placeSearchText([name]),
      ...over,
    })
    .returning();
  await db.insert(placeDistances).values({
    originId: origin!.id,
    placeId: place!.id,
    meters,
    source: 'road',
  });
  return place!.id;
}
