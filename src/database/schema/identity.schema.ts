import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  doublePrecision,
  index,
  inet,
  jsonb,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { createdAt, id, timestamptz, updatedAt } from './_columns.js';
import { table } from './_table.js';
import { places } from './locations.schema.js';
import {
  localeCode,
  loginResult,
  oauthProvider,
  staffRole,
  userKind,
} from './enums.js';

// docs/db/02-identity.md. Customers and staff are separate principals: a
// customer session never authorizes /admin, a staff session never authorizes
// customer routes.

/**
 * One row per buyer. Guests get a row at their first checkout, Google users
 * before they have a phone. Emails are stored lowercased (checked), so a plain
 * equality lookup uses the unique index.
 */
export const customers = table(
  'customers',
  {
    id: id(),
    phone: text(),
    fullName: text().notNull(),
    email: text(),
    emailVerifiedAt: timestamptz(),
    passwordHash: text(),
    avatarUrl: text(),
    blocked: boolean().notNull().default(false),
    blockedReason: text(),
    note: text(),
    lastOrderAt: timestamptz(),
    lastZoneName: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('customers_phone_key')
      .on(t.phone)
      .where(sql`${t.phone} is not null`),
    uniqueIndex('customers_email_key')
      .on(t.email)
      .where(sql`${t.email} is not null`),
    index().on(t.blocked),
    index().on(t.lastOrderAt),
    check('customers_email_lowercase', sql`${t.email} = lower(${t.email})`),
  ],
);

/**
 * Google (later other providers) link. `provider_sub` is the stable id; the
 * Google email may change. The raw ID token is never stored.
 */
export const customerOauthAccounts = table(
  'customer_oauth_accounts',
  {
    id: id(),
    customerId: uuid()
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    provider: oauthProvider().notNull(),
    providerSub: varchar({ length: 255 }).notNull(),
    email: text(),
    emailVerified: boolean().notNull().default(false),
    name: text(),
    givenName: text(),
    familyName: text(),
    pictureUrl: text(),
    locale: text(),
    hostedDomain: text(),
    rawClaims: jsonb().$type<Record<string, unknown>>(),
    lastLoginAt: timestamptz(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex().on(t.provider, t.providerSub),
    // Also serves lookups by customer_id (leading column).
    uniqueIndex().on(t.customerId, t.provider),
  ],
);

/** The storefront language switch, kept for signed-in customers. */
export const customerPreferences = table('customer_preferences', {
  customerId: uuid()
    .primaryKey()
    .references(() => customers.id, { onDelete: 'cascade' }),
  locale: localeCode().notNull().default('en'),
  marketingSms: boolean().notNull().default(true),
  updatedAt: updatedAt(),
});

export const customerTags = table(
  'customer_tags',
  {
    customerId: uuid()
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    tag: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.customerId, t.tag] }), index().on(t.tag)],
);

/** Saved delivery places. Checkout copies one onto the order as a snapshot. */
export const customerAddresses = table(
  'customer_addresses',
  {
    id: id(),
    customerId: uuid()
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    label: text().notNull(),
    /** Someone else who receives it. Null: the customer. */
    recipientName: text(),
    phone: text(),
    /** Null: the exact point is what counts, or the place was removed. */
    placeId: uuid().references(() => places.id, { onDelete: 'set null' }),
    placeName: text().notNull(),
    lat: doublePrecision().notNull(),
    lng: doublePrecision().notNull(),
    /** Building, floor or landmark. */
    address: text().notNull(),
    isDefault: boolean().notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index().on(t.customerId),
    index().on(t.placeId),
    uniqueIndex('customer_addresses_one_default')
      .on(t.customerId)
      .where(sql`${t.isDefault}`),
    check('customer_addresses_lat_check', sql`${t.lat} between 3 and 15`),
    check('customer_addresses_lng_check', sql`${t.lng} between 32 and 49`),
  ],
);

export const customerEmailVerifications = table(
  'customer_email_verifications',
  {
    id: id(),
    customerId: uuid()
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    email: text().notNull(),
    tokenHash: text().notNull().unique(),
    expiresAt: timestamptz().notNull(),
    consumedAt: timestamptz(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.customerId)],
);

export const customerPasswordResets = table(
  'customer_password_resets',
  {
    id: id(),
    customerId: uuid()
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    tokenHash: text().notNull().unique(),
    expiresAt: timestamptz().notNull(),
    consumedAt: timestamptz(),
    requestedIp: inet(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.customerId)],
);

/** Staff roles are data. `staff_users.role` must name an existing role. */
export const roles = table('roles', {
  id: id(),
  code: staffRole().notNull().unique(),
  name: text().notNull(),
  description: text(),
});

export const permissions = table('permissions', {
  id: id(),
  /** For example `products.write`, `payments.approve`. */
  code: text().notNull().unique(),
  name: text().notNull(),
  /** catalog, orders, payments, marketing, store, reports. */
  area: text().notNull(),
});

export const rolePermissions = table(
  'role_permissions',
  {
    roleId: uuid()
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
    permissionId: uuid()
      .notNull()
      .references(() => permissions.id, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.roleId, t.permissionId] }),
    index().on(t.permissionId),
  ],
);

/**
 * Staff accounts. Never hard-deleted: deactivate with `is_active`, which the
 * session check reads on every request.
 */
export const staffUsers = table(
  'staff_users',
  {
    id: id(),
    fullName: text().notNull(),
    email: text().notNull().unique(),
    passwordHash: text().notNull(),
    role: staffRole()
      .notNull()
      .references(() => roles.code),
    isActive: boolean().notNull().default(true),
    lastLoginAt: timestamptz(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index().on(t.role),
    check('staff_users_email_lowercase', sql`${t.email} = lower(${t.email})`),
  ],
);

export const staffPasswordResets = table(
  'staff_password_resets',
  {
    id: id(),
    staffUserId: uuid()
      .notNull()
      .references(() => staffUsers.id, { onDelete: 'cascade' }),
    tokenHash: text().notNull().unique(),
    expiresAt: timestamptz().notNull(),
    consumedAt: timestamptz(),
    requestedIp: inet(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.staffUserId)],
);

/**
 * Server-side sessions. Only `sha256(token)` is stored, never the cookie
 * value. `user_id` points at a customer or a staff user depending on
 * `user_kind`, so it has no foreign key.
 */
export const sessions = table(
  'sessions',
  {
    id: id(),
    userKind: userKind().notNull(),
    userId: uuid().notNull(),
    tokenHash: text().notNull().unique(),
    expiresAt: timestamptz().notNull(),
    /** Staff hard maximum. Null for customers. */
    absoluteExpiresAt: timestamptz(),
    ip: inet(),
    userAgent: text(),
    createdAt: createdAt(),
    lastSeenAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [index().on(t.userKind, t.userId), index().on(t.expiresAt)],
);

/** Durable record of every login attempt (lockout, support, audit). */
export const loginEvents = table(
  'login_events',
  {
    id: id(),
    userKind: userKind().notNull(),
    /** Null when the email is unknown. Polymorphic, so no foreign key. */
    userId: uuid(),
    email: text(),
    provider: text().notNull(),
    result: loginResult().notNull(),
    ip: inet(),
    userAgent: text(),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.email, t.createdAt),
    index().on(t.ip, t.createdAt),
    index().on(t.userId),
    check(
      'login_events_provider_check',
      sql`${t.provider} in ('password', 'google')`,
    ),
  ],
);

/** Stable key for a guest before checkout: cart, search history, campaign touch. */
export const guestIdentities = table(
  'guest_identities',
  {
    id: id(),
    guestTokenHash: text().notNull().unique(),
    customerId: uuid().references(() => customers.id, {
      onDelete: 'set null',
    }),
    firstSeenAt: timestamptz().notNull().defaultNow(),
    lastSeenAt: timestamptz().notNull().defaultNow(),
    locale: localeCode(),
  },
  (t) => [index().on(t.customerId)],
);
