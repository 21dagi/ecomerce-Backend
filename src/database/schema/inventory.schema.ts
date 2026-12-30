import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, id, timestamptz, updatedAt } from './_columns.js';
import { table } from './_table.js';
import { products, productVariants } from './catalog.schema.js';
import { reservationStatus, stockReason } from './enums.js';
import { customers, staffUsers } from './identity.schema.js';
import { orderItems, orders } from './orders.schema.js';

// docs/db/04-inventory-and-cart.md (stock). Movements are append-only.

/**
 * One delivery of units for products the store already sells. The products and
 * quantities are the `stock_movements` that point at it.
 */
export const stockReceipts = table(
  'stock_receipts',
  {
    id: id(),
    /** Shown to staff as RCV-1001. */
    receiptNumber: integer()
      .notNull()
      .generatedAlwaysAsIdentity({ startWith: 1001 })
      .unique(),
    /** Sent by the form. Stops a repeated request from adding stock twice. */
    requestId: uuid().notNull().unique(),
    /** Supplier or invoice number. */
    note: text(),
    lineCount: integer().notNull(),
    unitCount: integer().notNull(),
    staffUserId: uuid()
      .notNull()
      .references(() => staffUsers.id),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.createdAt),
    check('stock_receipts_unit_count_check', sql`${t.unitCount} > 0`),
  ],
);

/** Inventory history: one row per on-hand quantity change. */
export const stockMovements = table(
  'stock_movements',
  {
    id: id(),
    productId: uuid()
      .notNull()
      .references(() => products.id),
    variantId: uuid().references(() => productVariants.id),
    productName: text().notNull(),
    sku: text().notNull(),
    /** Negative when stock leaves. */
    delta: integer().notNull(),
    /** On-hand quantity after the change. */
    quantityAfter: integer().notNull(),
    reason: stockReason().notNull(),
    /** Order number when the reason is an order. */
    note: text(),
    orderId: uuid().references(() => orders.id),
    /** Set when the units came in with a restock. */
    receiptId: uuid().references(() => stockReceipts.id),
    staffUserId: uuid().references(() => staffUsers.id),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.productId, t.createdAt),
    index().on(t.variantId),
    index().on(t.orderId),
    index().on(t.receiptId),
    index().on(t.reason),
    check('stock_movements_delta_check', sql`${t.delta} <> 0`),
    check('stock_movements_quantity_check', sql`${t.quantityAfter} >= 0`),
  ],
);

/**
 * Units set aside for one buyer. A row starts as a checkout hold (customer, no
 * order) and becomes an order hold when the order is confirmed. Expiry releases
 * it without touching on-hand stock. `reserved_qty` changes in the same
 * transaction, so it always equals the sum of the `held` rows.
 */
export const stockReservations = table(
  'stock_reservations',
  {
    id: id(),
    /** Null while the customer is still at checkout. */
    orderId: uuid().references(() => orders.id),
    orderItemId: uuid().references(() => orderItems.id),
    /** Who the units are for. Null only on orders older than checkout holds. */
    customerId: uuid().references(() => customers.id),
    productId: uuid()
      .notNull()
      .references(() => products.id),
    variantId: uuid().references(() => productVariants.id),
    quantity: integer().notNull(),
    /** Held for "Buy now", so changes in the cart leave it alone. */
    buyNow: boolean().notNull().default(false),
    /** Null: held until staff confirm or cancel (pay on delivery, or proof under review). */
    expiresAt: timestamptz(),
    status: reservationStatus().notNull().default('held'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index().on(t.status, t.expiresAt),
    index().on(t.orderId),
    index().on(t.orderItemId),
    index().on(t.productId, t.variantId, t.status),
    index().on(t.customerId, t.status),
    // One checkout hold per customer and item, so two tabs cannot hold twice.
    uniqueIndex('stock_reservations_checkout_product_key')
      .on(t.customerId, t.productId)
      .where(
        sql`${t.orderId} is null and ${t.variantId} is null and ${t.status} = 'held'`,
      ),
    uniqueIndex('stock_reservations_checkout_variant_key')
      .on(t.customerId, t.variantId)
      .where(
        sql`${t.orderId} is null and ${t.variantId} is not null and ${t.status} = 'held'`,
      ),
    check('stock_reservations_quantity_check', sql`${t.quantity} > 0`),
    check(
      'stock_reservations_owner_check',
      sql`(${t.orderId} is not null and ${t.orderItemId} is not null) or (${t.orderId} is null and ${t.orderItemId} is null and ${t.customerId} is not null and ${t.expiresAt} is not null)`,
    ),
  ],
);
