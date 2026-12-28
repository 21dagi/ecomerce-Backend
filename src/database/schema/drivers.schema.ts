import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  primaryKey,
  smallint,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, id, timestamptz, updatedAt } from './_columns.js';
import { table } from './_table.js';
import {
  applicationStatus,
  deliveryRequestStatus,
  vehicleField,
} from './enums.js';
import { customers, staffUsers } from './identity.schema.js';
import { mediaFiles } from './operations.schema.js';

// docs/db/11-drivers-and-delivery-requests.md. `delivery_request_orders`
// lives in orders.schema.ts, next to the orders it points at.

/**
 * Delivery companies such as Feres or Ride. Only approved, active ones are
 * offered when staff assign a driver.
 */
export const deliveryCompanies = table(
  'delivery_companies',
  {
    id: id(),
    name: text().notNull(),
    phone: text().notNull(),
    address: text().notNull(),
    contactPerson: text(),
    /** What the company says it has. Information only, never a limit. */
    declaredDriverCount: integer(),
    status: applicationStatus().notNull().default('pending'),
    active: boolean().notNull().default(true),
    /** Set when a customer applied through "Work with us". Null: staff added it. */
    applicantCustomerId: uuid().references(() => customers.id),
    /** The staff member who added it. Null for applications. */
    createdBy: uuid().references(() => staffUsers.id),
    reviewedBy: uuid().references(() => staffUsers.id),
    reviewedAt: timestamptz(),
    /** Shown to the applicant. */
    rejectionReason: text(),
    /** Staff only. */
    note: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // A rejected application must not block a corrected one.
    uniqueIndex('delivery_companies_name_key')
      .on(sql`lower(${t.name})`)
      .where(sql`${t.status} <> 'rejected'`),
    uniqueIndex('delivery_companies_applicant_key')
      .on(t.applicantCustomerId)
      .where(sql`${t.status} <> 'rejected'`),
    index().on(t.status, t.createdAt),
    check(
      'delivery_companies_declared_driver_count_check',
      sql`${t.declaredDriverCount} > 0`,
    ),
    check(
      'delivery_companies_rejection_reason_check',
      sql`${t.status} <> 'rejected' or ${t.rejectionReason} is not null`,
    ),
  ],
);

/**
 * People who deliver orders, on their own or for a company. A driver can be
 * assigned only when approved, active, and complete (a vehicle and at least
 * one available day). Shipments snapshot name and phone.
 */
export const drivers = table(
  'drivers',
  {
    id: id(),
    /** Null: the driver works for themselves. */
    companyId: uuid().references(() => deliveryCompanies.id),
    name: text().notNull(),
    /** `+251…`. Delivery requests are sent here. */
    phone: text().notNull(),
    /**
     * Free text from before drivers were registered, shown as a hint until
     * the vehicle is filled in. Always null for new drivers.
     */
    vehicle: text(),
    /** ISO weekdays, 1 (Monday) to 7 (Sunday), in the store timezone. */
    availableDays: smallint()
      .array()
      .notNull()
      .default(sql`'{}'::smallint[]`),
    /** Last day of an absence. Null: not away. */
    awayUntil: date(),
    /** Optional driver licence, an image or PDF in the private bucket. */
    licenceMediaId: uuid().references(() => mediaFiles.id, {
      onDelete: 'set null',
    }),
    status: applicationStatus().notNull().default('pending'),
    active: boolean().notNull().default(true),
    /** Set when a customer applied through "Work with us". Null: staff added them. */
    applicantCustomerId: uuid().references(() => customers.id),
    /** The staff member who added them. Null for applications. */
    createdBy: uuid().references(() => staffUsers.id),
    reviewedBy: uuid().references(() => staffUsers.id),
    reviewedAt: timestamptz(),
    /** Shown to the applicant. */
    rejectionReason: text(),
    /** Staff only. */
    note: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('drivers_phone_key')
      .on(t.phone)
      .where(sql`${t.status} <> 'rejected'`),
    // One self application per account. Company owners add many drivers.
    uniqueIndex('drivers_self_applicant_key')
      .on(t.applicantCustomerId)
      .where(sql`${t.companyId} is null and ${t.status} <> 'rejected'`),
    index().on(t.companyId),
    index().on(t.status, t.createdAt),
    check(
      'drivers_available_days_check',
      sql`${t.availableDays} <@ '{1,2,3,4,5,6,7}'::smallint[]`,
    ),
    check(
      'drivers_rejection_reason_check',
      sql`${t.status} <> 'rejected' or ${t.rejectionReason} is not null`,
    ),
  ],
);

/** Car, motorcycle, truck and so on, with the form fields each one shows. */
export const vehicleTypes = table('vehicle_types', {
  id: id(),
  /** Stable key for code: `car`, `motorcycle`, `other`. */
  code: text().notNull().unique(),
  name: text().notNull(),
  /** Fields the form shows for this type, in order. */
  fields: vehicleField().array().notNull(),
  plateRequired: boolean().notNull().default(true),
  active: boolean().notNull().default(true),
  sortOrder: integer().notNull().default(0),
});

/**
 * Dropdown choices. Values typed under "Other" stay on the driver's vehicle
 * and are never added here.
 */
export const vehicleOptions = table(
  'vehicle_options',
  {
    id: id(),
    /** Null: offered for every type, such as colors. */
    vehicleTypeId: uuid().references(() => vehicleTypes.id, {
      onDelete: 'cascade',
    }),
    field: vehicleField().notNull(),
    /** The brand a model belongs to. */
    parentId: uuid().references((): AnyPgColumn => vehicleOptions.id, {
      onDelete: 'cascade',
    }),
    /** Seats and load capacity (kg) hold a plain whole number. */
    value: text().notNull(),
    active: boolean().notNull().default(true),
    sortOrder: integer().notNull().default(0),
  },
  (t) => [
    unique('vehicle_options_value_key')
      .on(t.vehicleTypeId, t.field, t.parentId, t.value)
      .nullsNotDistinct(),
    index().on(t.parentId),
    check(
      'vehicle_options_parent_check',
      sql`(${t.field} = 'model') = (${t.parentId} is not null)`,
    ),
    check(
      'vehicle_options_number_check',
      sql`${t.field} not in ('seats', 'load_capacity') or ${t.value} ~ '^[1-9][0-9]*$'`,
    ),
  ],
);

/** The one vehicle a driver uses. Values are copied from the options or typed. */
export const driverVehicles = table(
  'driver_vehicles',
  {
    id: id(),
    driverId: uuid()
      .notNull()
      .unique()
      .references(() => drivers.id, { onDelete: 'cascade' }),
    vehicleTypeId: uuid()
      .notNull()
      .references(() => vehicleTypes.id),
    /** What the vehicle is, when the type is `other`. */
    customType: text(),
    brand: text(),
    model: text(),
    color: text(),
    /** As written on the vehicle. Null only for types without plates. */
    plate: text(),
    /**
     * False once the driver is rejected, so the plate can be registered
     * again. Changed in the same transaction as the driver's status.
     */
    plateReserved: boolean().notNull().default(true),
    seats: smallint(),
    loadCapacityKg: integer(),
    /** `125 cc` or `Electric`. */
    engineSize: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // "3-A12345" and "3 a12345" are the same plate.
    uniqueIndex('driver_vehicles_plate_key')
      .on(sql`regexp_replace(upper(${t.plate}), '[[:space:]./-]', '', 'g')`)
      .where(sql`${t.plateReserved}`),
    index().on(t.vehicleTypeId),
    check('driver_vehicles_seats_check', sql`${t.seats} > 0`),
    check('driver_vehicles_load_check', sql`${t.loadCapacityKg} > 0`),
  ],
);

/**
 * One request to one driver, for one or more orders. The driver answers for
 * all of them through the SMS link. A new driver means a new row, so every
 * refusal and missed answer is kept.
 */
export const deliveryRequests = table(
  'delivery_requests',
  {
    id: id(),
    driverId: uuid()
      .notNull()
      .references(() => drivers.id),
    driverName: text().notNull(),
    driverPhone: text().notNull(),
    /** Null for a driver who works for themselves. */
    companyName: text(),
    deliveryDate: date().notNull(),
    /** Shown to the driver. */
    note: text(),
    status: deliveryRequestStatus().notNull().default('waiting'),
    /**
     * SHA-256 of the link code. The code itself is never stored. Null once the
     * link is dead, so only live links are searched.
     */
    tokenHash: text(),
    /** After this the driver can no longer accept. Resending never moves it. */
    expiresAt: timestamptz().notNull(),
    respondedAt: timestamptz(),
    /** Set when staff confirmed by phone. Null: the driver used the link. */
    confirmedBy: uuid().references(() => staffUsers.id),
    /** Why the driver declined or withdrew, or why staff cancelled. */
    reason: text(),
    /** Who sent the request. */
    staffUserId: uuid()
      .notNull()
      .references(() => staffUsers.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('delivery_requests_live_token_key')
      .on(t.tokenHash)
      .where(sql`${t.tokenHash} is not null`),
    index().on(t.driverId, t.createdAt),
    // Serves the sweep that expires unanswered requests.
    index().on(t.status, t.expiresAt),
    check(
      'delivery_requests_responded_check',
      sql`${t.status} not in ('accepted', 'declined', 'withdrawn') or ${t.respondedAt} is not null`,
    ),
  ],
);

/**
 * What deleted requests said about a driver, per Addis Ababa day they were
 * sent. Reports add these to the requests that still exist.
 */
export const driverRequestTotals = table(
  'driver_request_totals',
  {
    driverId: uuid()
      .notNull()
      .references(() => drivers.id, { onDelete: 'cascade' }),
    day: date().notNull(),
    declined: integer().notNull().default(0),
    expired: integer().notNull().default(0),
    withdrawn: integer().notNull().default(0),
    cancelled: integer().notNull().default(0),
    /** Answers through the link, and the seconds they took together. */
    answers: integer().notNull().default(0),
    answerSeconds: bigint({ mode: 'number' }).notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.driverId, t.day] })],
);
