import {
  date,
  index,
  integer,
  primaryKey,
  text,
  uuid,
} from 'drizzle-orm/pg-core';
import { id, money, timestamptz, updatedAt } from './_columns.js';
import { table } from './_table.js';
import { categories, products, productVariants } from './catalog.schema.js';
import { paymentMethod } from './enums.js';

// docs/db/09-admin-and-reports.md (dashboard rollups). Every rollup can be
// rebuilt from the source rows; `day` is an Addis Ababa calendar day.

/** Dashboard "Daily sales" and the reports sales summary. */
export const dailySalesRollups = table('daily_sales_rollups', {
  day: date().primaryKey(),
  ordersPlaced: integer().notNull().default(0),
  ordersPaid: integer().notNull().default(0),
  ordersCancelled: integer().notNull().default(0),
  /** Successful payments. */
  grossSalesEtb: money().notNull().default('0'),
  discountEtb: money().notNull().default('0'),
  deliveryFeeEtb: money().notNull().default('0'),
  refundEtb: money().notNull().default('0'),
  netSalesEtb: money().notNull().default('0'),
  updatedAt: updatedAt(),
});

/** Successful payments by Gibe method and Chapa `payment_method` string. */
export const dailyPaymentMethodRollups = table(
  'daily_payment_method_rollups',
  {
    day: date().notNull(),
    method: paymentMethod().notNull(),
    /** telebirr, cbebirr, mpesa, or empty. */
    gatewayMethod: text().notNull().default(''),
    orders: integer().notNull().default(0),
    amountEtb: money().notNull().default('0'),
    /** Chapa fees. */
    chargeEtb: money().notNull().default('0'),
  },
  (t) => [primaryKey({ columns: [t.day, t.method, t.gatewayMethod] })],
);

export const dailyProductSalesRollups = table(
  'daily_product_sales_rollups',
  {
    day: date().notNull(),
    productId: uuid()
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    quantity: integer().notNull().default(0),
    salesEtb: money().notNull().default('0'),
  },
  (t) => [
    primaryKey({ columns: [t.day, t.productId] }),
    index().on(t.productId, t.day),
  ],
);

export const dailyCategorySalesRollups = table(
  'daily_category_sales_rollups',
  {
    day: date().notNull(),
    categoryId: uuid()
      .notNull()
      .references(() => categories.id, { onDelete: 'cascade' }),
    quantity: integer().notNull().default(0),
    salesEtb: money().notNull().default('0'),
  },
  (t) => [
    primaryKey({ columns: [t.day, t.categoryId] }),
    index().on(t.categoryId, t.day),
  ],
);

/** Repeat customers and spend, grouped by phone. */
export const dailyCustomerRollups = table(
  'daily_customer_rollups',
  {
    day: date().notNull(),
    customerId: uuid(),
    phone: text().notNull(),
    orders: integer().notNull().default(0),
    spentEtb: money().notNull().default('0'),
  },
  (t) => [
    primaryKey({ columns: [t.day, t.phone] }),
    index().on(t.phone),
    index().on(t.customerId),
  ],
);

/** Dashboard low-stock list. May be replaced by a live query later. */
export const inventoryAlertSnapshots = table(
  'inventory_alert_snapshots',
  {
    id: id(),
    productId: uuid()
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    variantId: uuid().references(() => productVariants.id, {
      onDelete: 'cascade',
    }),
    availableQty: integer().notNull(),
    lowStockAt: integer().notNull(),
    capturedAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [index().on(t.capturedAt), index().on(t.productId)],
);
