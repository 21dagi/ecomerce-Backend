import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  inet,
  integer,
  jsonb,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, id, timestamptz, updatedAt } from './_columns.js';
import { table } from './_table.js';
import {
  exportStatus,
  mediaKind,
  notificationKind,
  smsTemplateKind,
  userKind,
} from './enums.js';
import { deliveryRequests } from './drivers.schema.js';
import { staffUsers } from './identity.schema.js';
import { orders, shipments } from './orders.schema.js';

// docs/db/09-admin-and-reports.md (settings, SMS, notifications, audit,
// media, outbox, exports).

/**
 * The single store-settings row (enforced by a unique index on a constant).
 * SMS templates use `{order}`, `{courier}` and `{phone}`.
 */
export const storeSettings = table(
  'store_settings',
  {
    id: id(),
    storeName: text().notNull(),
    supportEmail: text().notNull(),
    supportPhone: text().notNull(),
    /** Shown in the storefront footer. Empty: not shown. */
    storeAddress: text().notNull().default('Bole Dembel, Addis Ababa'),
    pickupNote: text().notNull(),
    /** AfroMessage, GeeZ SMS or SMSEthiopia. */
    smsProvider: text().notNull(),
    orderSms: text().notNull(),
    paymentSms: text().notNull(),
    dispatchSms: text().notNull(),
    telegramUrl: text(),
    whatsappUrl: text(),
    /** How long a pay-first order keeps its stock while it waits for payment. */
    reservationMinutes: integer().notNull().default(360),
    /** How long checkout keeps the stock before the order is confirmed. Null: the time to pay. */
    checkoutHoldMinutes: integer().default(15),
    /** Unfinished orders one customer can have, so nobody can lock the shop. */
    maxUnpaidOrders: integer().notNull().default(3),
    /** How long a driver has to answer a delivery request. */
    driverResponseMinutes: integer().notNull().default(60),
    /** Days after delivery in which buyers can ask for a refund. New orders keep it. */
    refundDays: integer().notNull().default(7),
    /** Where drivers collect packages. Null: use the pickup note. */
    pickupAddress: text(),
    /** Uses `{count}`, `{date}`, `{time}` and `{link}`. */
    driverSms: text()
      .notNull()
      .default(
        'Gibe: {count} to deliver on {date}. Please answer before {time}: {link}',
      ),
    currency: text().notNull().default('ETB'),
    timezone: text().notNull().default('Africa/Addis_Ababa'),
    updatedBy: uuid().references(() => staffUsers.id),
    updatedAt: updatedAt(),
  },
  () => [
    uniqueIndex('store_settings_single_row').on(sql`(true)`),
    check(
      'store_settings_refund_days_check',
      sql`refund_days between 1 and 365`,
    ),
    check(
      'store_settings_reservation_minutes_check',
      sql`reservation_minutes > 0`,
    ),
    check(
      'store_settings_checkout_hold_minutes_check',
      sql`checkout_hold_minutes > 0`,
    ),
    check('store_settings_max_unpaid_orders_check', sql`max_unpaid_orders > 0`),
    check(
      'store_settings_driver_response_minutes_check',
      sql`driver_response_minutes > 0`,
    ),
  ],
);

/** Every SMS send. A failed SMS never rolls back the order. */
export const smsMessages = table(
  'sms_messages',
  {
    id: id(),
    orderId: uuid().references(() => orders.id),
    /** Lets every new shipment announce its driver, not only the first. */
    shipmentId: uuid().references(() => shipments.id),
    deliveryRequestId: uuid().references(() => deliveryRequests.id),
    phone: text().notNull(),
    templateKind: smsTemplateKind().notNull(),
    /** Rendered template. */
    body: text().notNull(),
    provider: text().notNull(),
    providerMessageId: text(),
    providerStatus: text(),
    error: text(),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.orderId),
    index().on(t.deliveryRequestId),
    index().on(t.phone, t.createdAt),
  ],
);

/**
 * Header notifications for staff and customers. `user_id` is polymorphic
 * (by `audience`) and null for broadcast staff notices.
 */
export const notifications = table(
  'notifications',
  {
    id: id(),
    audience: userKind().notNull(),
    userId: uuid(),
    kind: notificationKind().notNull(),
    title: text().notNull(),
    body: text(),
    /** Deep link. */
    href: text(),
    /** order, product, payment. */
    entity: text(),
    entityId: uuid(),
    readAt: timestamptz(),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.audience, t.userId, t.createdAt.desc()),
    index().on(t.readAt),
  ],
);

/**
 * Price, stock, payment approval, refund, order stage, staff role, settings
 * and customer-block changes. `staff_user_id` is null for system jobs.
 */
export const auditLogs = table(
  'audit_logs',
  {
    id: id(),
    staffUserId: uuid().references(() => staffUsers.id),
    action: text().notNull(),
    entity: text().notNull(),
    entityId: uuid(),
    before: jsonb().$type<Record<string, unknown>>(),
    after: jsonb().$type<Record<string, unknown>>(),
    ip: inet(),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.entity, t.entityId),
    index().on(t.createdAt),
    index().on(t.staffUserId),
  ],
);

/**
 * Objects in MinIO. Postgres keeps only the key and URL, never the bytes.
 * `uploaded_by` is polymorphic (by `uploaded_by_kind`), so it has no FK.
 */
export const mediaFiles = table(
  'media_files',
  {
    id: id(),
    kind: mediaKind().notNull(),
    /** `gibe-public` or `gibe-private`. */
    bucket: text().notNull(),
    objectKey: text().notNull().unique(),
    /** Public URL; empty for private receipts. */
    url: text().notNull().default(''),
    mimeType: text().notNull(),
    byteSize: integer().notNull(),
    width: integer(),
    height: integer(),
    /** Must be true for live ad images. */
    hasAlpha: boolean().notNull().default(false),
    uploadedByKind: userKind(),
    uploadedBy: uuid(),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.kind),
    check('media_files_byte_size_check', sql`${t.byteSize} >= 0`),
  ],
);

/**
 * Written in the same transaction as the business row; the worker publishes
 * SMS, reservation expiry and cache invalidation from here.
 */
export const outboxEvents = table(
  'outbox_events',
  {
    id: id(),
    topic: text().notNull(),
    payload: jsonb().$type<Record<string, unknown>>().notNull(),
    createdAt: createdAt(),
    publishedAt: timestamptz(),
  },
  (t) => [index().on(t.publishedAt, t.createdAt)],
);

/** CSV and Excel exports. The file goes to the private bucket. */
export const reportExports = table(
  'report_exports',
  {
    id: id(),
    staffUserId: uuid()
      .notNull()
      .references(() => staffUsers.id),
    kind: text().notNull(),
    filters: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    status: exportStatus().notNull().default('queued'),
    mediaId: uuid().references(() => mediaFiles.id),
    error: text(),
    createdAt: createdAt(),
    finishedAt: timestamptz(),
  },
  (t) => [
    index().on(t.staffUserId, t.createdAt),
    index().on(t.status),
    check(
      'report_exports_kind_check',
      sql`${t.kind} in ('orders_csv', 'orders_xlsx', 'sales', 'campaigns')`,
    ),
  ],
);
