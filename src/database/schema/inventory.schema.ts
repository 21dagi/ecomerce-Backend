import { sql } from 'drizzle-orm';
import { check, index, integer, text, uuid } from 'drizzle-orm/pg-core';
import { createdAt, id, timestamptz, updatedAt } from './_columns.js';
import { table } from './_table.js';
import { products, productVariants } from './catalog.schema.js';
import { reservationStatus, stockReason } from './enums.js';
import { staffUsers } from './identity.schema.js';
import { orderItems, orders } from './orders.schema.js';

// docs/db/04-inventory-and-cart.md (stock). Movements are append-only.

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
    staffUserId: uuid().references(() => staffUsers.id),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.productId, t.createdAt),
    index().on(t.variantId),
    index().on(t.orderId),
    index().on(t.reason),
    check('stock_movements_delta_check', sql`${t.delta} <> 0`),
    check('stock_movements_quantity_check', sql`${t.quantityAfter} >= 0`),
  ],
);

/**
 * One hold per order line. Expiry releases the hold without touching
 * on-hand stock; `reserved_qty` changes in the same transaction.
 */
export const stockReservations = table(
  'stock_reservations',
  {
    id: id(),
    orderId: uuid()
      .notNull()
      .references(() => orders.id),
    orderItemId: uuid()
      .notNull()
      .references(() => orderItems.id),
    productId: uuid()
      .notNull()
      .references(() => products.id),
    variantId: uuid().references(() => productVariants.id),
    quantity: integer().notNull(),
    expiresAt: timestamptz().notNull(),
    status: reservationStatus().notNull().default('held'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index().on(t.status, t.expiresAt),
    index().on(t.orderId),
    index().on(t.orderItemId),
    index().on(t.productId, t.variantId, t.status),
    check('stock_reservations_quantity_check', sql`${t.quantity} > 0`),
  ],
);
