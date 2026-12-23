import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  inet,
  integer,
  text,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, id, money, updatedAt } from './_columns.js';
import { table } from './_table.js';
import { products } from './catalog.schema.js';
import { quoteStatus } from './enums.js';
import { customers, staffUsers } from './identity.schema.js';
import { orderItems, orders } from './orders.schema.js';

// docs/db/08-reviews-search-recommendations.md (quotes and warranty).

/** Public quote form. Staff set the status and an internal note. */
export const quoteRequests = table(
  'quote_requests',
  {
    id: id(),
    company: text(),
    contactName: text().notNull(),
    phone: text().notNull(),
    email: text(),
    /** Free text today. */
    need: text().notNull(),
    status: quoteStatus().notNull().default('new'),
    internalNote: text(),
    quotedTotalEtb: money(),
    customerId: uuid().references(() => customers.id, {
      onDelete: 'set null',
    }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index().on(t.status, t.createdAt),
    index().on(t.customerId),
    check(
      'quote_requests_total_check',
      sql`${t.quotedTotalEtb} is null or ${t.quotedTotalEtb} >= 0`,
    ),
  ],
);

/** Proforma lines (phase 2). Created now so the quote screen can grow. */
export const quoteItems = table(
  'quote_items',
  {
    id: id(),
    quoteId: uuid()
      .notNull()
      .references(() => quoteRequests.id, { onDelete: 'cascade' }),
    productId: uuid()
      .notNull()
      .references(() => products.id),
    productName: text().notNull(),
    quantity: integer().notNull(),
    unitPriceEtb: money().notNull(),
  },
  (t) => [
    index().on(t.quoteId),
    index().on(t.productId),
    check('quote_items_quantity_check', sql`${t.quantity} >= 1`),
    check('quote_items_unit_price_check', sql`${t.unitPriceEtb} >= 0`),
  ],
);

export const quoteEvents = table(
  'quote_events',
  {
    id: id(),
    quoteId: uuid()
      .notNull()
      .references(() => quoteRequests.id, { onDelete: 'cascade' }),
    type: text().notNull(),
    detail: text(),
    staffUserId: uuid().references(() => staffUsers.id),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.quoteId, t.createdAt),
    check(
      'quote_events_type_check',
      sql`${t.type} in ('created', 'quoted', 'accepted', 'closed', 'note')`,
    ),
  ],
);

/** Looked up publicly by serial. The public answer never includes the phone. */
export const warrantyUnits = table(
  'warranty_units',
  {
    id: id(),
    serial: text().notNull().unique(),
    orderId: uuid().references(() => orders.id),
    orderNumber: text(),
    orderItemId: uuid().references(() => orderItems.id),
    productId: uuid().references(() => products.id),
    productName: text().notNull(),
    customerName: text(),
    /** Hidden on public lookup. */
    phone: text(),
    startsOn: date().notNull(),
    endsOn: date().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index().on(t.orderId),
    index().on(t.phone),
    check('warranty_units_window_check', sql`${t.endsOn} >= ${t.startsOn}`),
  ],
);

/** Log of public serial checks, for abuse review. */
export const warrantyLookups = table(
  'warranty_lookups',
  {
    id: id(),
    serial: text().notNull(),
    found: boolean().notNull(),
    ip: inet(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.ip, t.createdAt), index().on(t.createdAt)],
);
