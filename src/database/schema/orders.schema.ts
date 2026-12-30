import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, id, money, timestamptz, updatedAt } from './_columns.js';
import { table } from './_table.js';
import { products, productVariants } from './catalog.schema.js';
import { deliveryZones } from './delivery.schema.js';
import { deliveryRequests, drivers } from './drivers.schema.js';
import {
  fulfillmentType,
  localeCode,
  orderEventType,
  orderStage,
  paymentMethod,
  paymentStatus,
  paymentTiming,
  shipmentEventType,
  shipmentStatus,
} from './enums.js';
import { customers, guestIdentities, staffUsers } from './identity.schema.js';
import { places } from './locations.schema.js';
import { discountCodes } from './marketing.schema.js';

// docs/db/05-orders-and-shipments.md. Orders are never deleted; events and
// shipment history are append-only.

/**
 * Public order numbers: `GIBE-{year}-{last_value}`. Allocate the next value in
 * the same transaction as the order insert; a number is never reused.
 */
export const orderSequences = table(
  'order_sequences',
  {
    year: integer().primaryKey(),
    lastValue: integer().notNull(),
  },
  (t) => [check('order_sequences_last_value_check', sql`${t.lastValue} >= 0`)],
);

/**
 * One order per checkout. Name, phone, zone, address, fees and discount are
 * snapshots. Payment status and method are denormalized for list filters.
 */
export const orders = table(
  'orders',
  {
    id: id(),
    orderNumber: text().notNull().unique(),
    customerId: uuid().references(() => customers.id, {
      onDelete: 'set null',
    }),
    guestId: uuid().references(() => guestIdentities.id, {
      onDelete: 'set null',
    }),
    customerName: text().notNull(),
    /** `+251` plus 9 digits. */
    phone: text().notNull(),
    email: text(),
    /** The collection point, or the area of an order from before places. */
    zoneId: uuid().references(() => deliveryZones.id),
    /** The part of town. Lists and reports group orders by it. */
    deliveryZoneName: text().notNull(),
    deliveryRegion: text(),
    /** Building, floor or landmark. Pickup may copy the zone name. */
    deliveryAddress: text().notNull(),
    placeId: uuid().references(() => places.id, { onDelete: 'set null' }),
    /** Copied at checkout, so later changes never touch an order. */
    placeName: text(),
    placeLat: doublePrecision(),
    placeLng: doublePrecision(),
    deliveryKm: numeric({ precision: 6, scale: 1, mode: 'number' }),
    /** True: no road was found, so the distance is an estimate. */
    deliveryKmEstimated: boolean().notNull().default(false),
    pricePerKmEtb: money(),
    fulfillmentType: fulfillmentType().notNull(),
    subtotalEtb: money().notNull(),
    deliveryFeeEtb: money().notNull().default('0'),
    discountEtb: money().notNull().default('0'),
    discountCode: text(),
    discountId: uuid().references(() => discountCodes.id),
    totalEtb: money().notNull(),
    stage: orderStage().notNull().default('new'),
    paymentStatus: paymentStatus().notNull().default('pending'),
    paymentMethod: paymentMethod().notNull(),
    paymentTiming: paymentTiming().notNull().default('pre'),
    /** Until when a `pre` order can be paid, or staff can confirm a `post` order. */
    reservationExpiresAt: timestamptz(),
    /** The time this order was given. Later category changes do not touch it. */
    paymentMinutes: integer(),
    codCollectedAt: timestamptz(),
    codCollectedBy: uuid().references(() => staffUsers.id),
    placedAt: timestamptz().notNull().defaultNow(),
    confirmedAt: timestamptz(),
    packedAt: timestamptz(),
    dispatchedAt: timestamptz(),
    deliveredAt: timestamptz(),
    cancelledAt: timestamptz(),
    cancelReason: text(),
    /** Language at checkout, used for SMS. */
    locale: localeCode().notNull().default('en'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // Order lookup by phone and number; also serves phone-only filters.
    index().on(t.phone, t.orderNumber),
    index().on(t.placedAt),
    index().on(t.customerId),
    index().on(t.guestId),
    index().on(t.placeId),
    index().on(t.paymentStatus),
    // Admin payment queue; also serves stage-only filters.
    index().on(t.stage, t.paymentStatus),
    check(
      'orders_destination_check',
      sql`(${t.zoneId} is null) <> (${t.placeName} is null) and num_nonnulls(${t.placeName}, ${t.placeLat}, ${t.placeLng}, ${t.deliveryKm}, ${t.pricePerKmEtb}) in (0, 5)`,
    ),
    check('orders_subtotal_check', sql`${t.subtotalEtb} >= 0`),
    check('orders_delivery_fee_check', sql`${t.deliveryFeeEtb} >= 0`),
    check(
      'orders_discount_check',
      sql`${t.discountEtb} >= 0 and ${t.discountEtb} <= ${t.subtotalEtb}`,
    ),
    check(
      'orders_total_check',
      sql`${t.totalEtb} = ${t.subtotalEtb} + ${t.deliveryFeeEtb} - ${t.discountEtb}`,
    ),
  ],
);

/**
 * Name, SKU and price are copied at checkout. `stock_taken` is what this line
 * deducted, so a cancel returns exactly that.
 */
export const orderItems = table(
  'order_items',
  {
    id: id(),
    orderId: uuid()
      .notNull()
      .references(() => orders.id),
    productId: uuid()
      .notNull()
      .references(() => products.id),
    variantId: uuid().references(() => productVariants.id),
    productName: text().notNull(),
    variantName: text(),
    sku: text().notNull(),
    quantity: integer().notNull(),
    /** Includes the variant extra. */
    unitPriceEtb: money().notNull(),
    compareEtb: money().notNull().default('0'),
    lineTotalEtb: money().notNull(),
    stockTaken: integer().notNull().default(0),
    /**
     * Days after delivery in which the buyer can ask for a refund, as it was
     * when they ordered. Null: no refunds.
     */
    refundDays: integer(),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.orderId),
    index().on(t.productId),
    index().on(t.variantId),
    check('order_items_refund_days_check', sql`${t.refundDays} >= 1`),
    check('order_items_quantity_check', sql`${t.quantity} >= 1`),
    check('order_items_unit_price_check', sql`${t.unitPriceEtb} >= 0`),
    check(
      'order_items_line_total_check',
      sql`${t.lineTotalEtb} = ${t.unitPriceEtb} * ${t.quantity}`,
    ),
    check(
      'order_items_stock_taken_check',
      sql`${t.stockTaken} between 0 and ${t.quantity}`,
    ),
  ],
);

/** Public timeline and admin activity. Private notes never reach customers. */
export const orderEvents = table(
  'order_events',
  {
    id: id(),
    orderId: uuid()
      .notNull()
      .references(() => orders.id),
    type: orderEventType().notNull(),
    detail: text(),
    isPrivate: boolean().notNull().default(false),
    staffUserId: uuid().references(() => staffUsers.id),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.orderId, t.createdAt),
    index().on(t.createdAt.desc()),
    index().on(t.type),
  ],
);

/** Before and after values of a staff edit to name, phone or address. */
export const orderEditHistory = table(
  'order_edit_history',
  {
    id: id(),
    orderId: uuid()
      .notNull()
      .references(() => orders.id),
    staffUserId: uuid()
      .notNull()
      .references(() => staffUsers.id),
    before: jsonb().$type<Record<string, unknown>>().notNull(),
    after: jsonb().$type<Record<string, unknown>>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.orderId, t.createdAt)],
);

/**
 * Every dispatch is its own row, so a failed delivery keeps its history.
 * Exactly one row per order may be current.
 */
export const shipments = table(
  'shipments',
  {
    id: id(),
    orderId: uuid()
      .notNull()
      .references(() => orders.id),
    courierId: uuid().references(() => drivers.id, { onDelete: 'set null' }),
    /** The request the driver accepted. Null for shipments from before requests. */
    deliveryRequestId: uuid().references(() => deliveryRequests.id),
    courierName: text().notNull(),
    courierPhone: text().notNull(),
    /** Defaults to `DLV-` plus the order number tail (set by the API). */
    reference: text().notNull(),
    expectedOn: date(),
    status: shipmentStatus().notNull().default('assigned'),
    isCurrent: boolean().notNull().default(true),
    dispatchedAt: timestamptz(),
    deliveredAt: timestamptz(),
    failedAt: timestamptz(),
    failureReason: text(),
    /** Pickup uses this as collected-by. */
    receivedBy: text(),
    /** Who dispatched. */
    staffUserId: uuid().references(() => staffUsers.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('shipments_one_current_per_order')
      .on(t.orderId)
      .where(sql`${t.isCurrent}`),
    index().on(t.orderId),
    index().on(t.reference),
    index().on(t.courierId),
    index().on(t.deliveryRequestId),
    index().on(t.status),
  ],
);

/** The orders one driver was asked to deliver together. */
export const deliveryRequestOrders = table(
  'delivery_request_orders',
  {
    id: id(),
    requestId: uuid()
      .notNull()
      .references(() => deliveryRequests.id),
    orderId: uuid()
      .notNull()
      .references(() => orders.id),
    /**
     * True while this driver has the order: asked, confirmed, or carrying it.
     * False once the request ends, or the order is delivered, returned,
     * cancelled or given to someone else.
     */
    isCurrent: boolean().notNull().default(true),
    /** When staff gave the package to the driver. */
    handedOverAt: timestamptz(),
    createdAt: createdAt(),
  },
  (t) => [
    unique().on(t.requestId, t.orderId),
    // Two staff members cannot ask two drivers for the same order.
    uniqueIndex('delivery_request_orders_one_current_per_order')
      .on(t.orderId)
      .where(sql`${t.isCurrent}`),
    index().on(t.orderId, t.createdAt),
  ],
);

/** Dedicated shipment history (assigned, failed, returned to packed, …). */
export const shipmentEvents = table(
  'shipment_events',
  {
    id: id(),
    shipmentId: uuid()
      .notNull()
      .references(() => shipments.id),
    orderId: uuid()
      .notNull()
      .references(() => orders.id),
    type: shipmentEventType().notNull(),
    detail: text(),
    /** Null when a job wrote the event. */
    staffUserId: uuid().references(() => staffUsers.id),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.orderId, t.createdAt),
    index().on(t.shipmentId, t.createdAt),
  ],
);
