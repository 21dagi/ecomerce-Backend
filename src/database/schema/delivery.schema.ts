import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  numeric,
  text,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { createdAt, id, updatedAt } from './_columns.js';
import { table } from './_table.js';

// docs/db/05-orders-and-shipments.md (delivery zones and couriers).

/** Checkout zones. Region is a column so later cities need no new table. */
export const deliveryZones = table(
  'delivery_zones',
  {
    id: id(),
    name: text().notNull(),
    region: text().notNull(),
    feeEtb: numeric({ precision: 10, scale: 2, mode: 'string' }).notNull(),
    estimatedDays: integer().notNull().default(1),
    codAllowed: boolean().notNull().default(false),
    isPickup: boolean().notNull().default(false),
    /** Checkout offers only active zones. */
    active: boolean().notNull().default(true),
    sortOrder: integer().notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // Also serves the region filter (leading column).
    uniqueIndex().on(t.region, t.name),
    index().on(t.active),
    check('delivery_zones_fee_check', sql`${t.feeEtb} >= 0`),
    check('delivery_zones_days_check', sql`${t.estimatedDays} >= 0`),
  ],
);

/** Inactive couriers cannot be assigned. Shipments snapshot name and phone. */
export const couriers = table('couriers', {
  id: id(),
  name: text().notNull(),
  phone: text().notNull(),
  vehicle: text(),
  active: boolean().notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});
