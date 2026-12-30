import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  primaryKey,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, id, timestamptz, updatedAt } from './_columns.js';
import { table } from './_table.js';
import { products, productVariants } from './catalog.schema.js';
import { customers, guestIdentities } from './identity.schema.js';

// docs/db/04-inventory-and-cart.md (shopper lists). Every list belongs to
// exactly one owner: a customer or a guest. These rows are disposable, so
// they go with their owner and with a deleted product.

/** One cart per customer and one per guest. */
export const carts = table(
  'carts',
  {
    id: id(),
    customerId: uuid().references(() => customers.id, { onDelete: 'cascade' }),
    guestId: uuid().references(() => guestIdentities.id, {
      onDelete: 'cascade',
    }),
    guestTokenHash: text(),
    currency: text().notNull().default('ETB'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('carts_customer_id_key')
      .on(t.customerId)
      .where(sql`${t.customerId} is not null`),
    uniqueIndex('carts_guest_id_key')
      .on(t.guestId)
      .where(sql`${t.guestId} is not null`),
    uniqueIndex('carts_guest_token_hash_key')
      .on(t.guestTokenHash)
      .where(sql`${t.guestTokenHash} is not null`),
    check(
      'carts_one_owner',
      sql`num_nonnulls(${t.customerId}, ${t.guestId}) = 1`,
    ),
  ],
);

/**
 * Product, optional variant and quantity. Price is never stored: the cart API
 * reads the live price. `NULLS NOT DISTINCT` makes a line without a variant
 * unique too. Checkout only takes the selected lines.
 */
export const cartItems = table(
  'cart_items',
  {
    id: id(),
    cartId: uuid()
      .notNull()
      .references(() => carts.id, { onDelete: 'cascade' }),
    productId: uuid()
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    variantId: uuid().references(() => productVariants.id, {
      onDelete: 'cascade',
    }),
    quantity: integer().notNull(),
    selected: boolean().notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('cart_items_line_key')
      .on(t.cartId, t.productId, t.variantId)
      .nullsNotDistinct(),
    index().on(t.productId),
    check('cart_items_quantity_check', sql`${t.quantity} >= 1`),
  ],
);

export const wishlists = table(
  'wishlists',
  {
    id: id(),
    customerId: uuid().references(() => customers.id, { onDelete: 'cascade' }),
    guestId: uuid().references(() => guestIdentities.id, {
      onDelete: 'cascade',
    }),
    productId: uuid()
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('wishlists_customer_product_key')
      .on(t.customerId, t.productId)
      .where(sql`${t.customerId} is not null`),
    uniqueIndex('wishlists_guest_product_key')
      .on(t.guestId, t.productId)
      .where(sql`${t.guestId} is not null`),
    index().on(t.productId),
    check(
      'wishlists_one_owner',
      sql`num_nonnulls(${t.customerId}, ${t.guestId}) = 1`,
    ),
  ],
);

/** At most three products; the API enforces the count. */
export const compareLists = table(
  'compare_lists',
  {
    id: id(),
    customerId: uuid().references(() => customers.id, { onDelete: 'cascade' }),
    guestId: uuid().references(() => guestIdentities.id, {
      onDelete: 'cascade',
    }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('compare_lists_customer_id_key')
      .on(t.customerId)
      .where(sql`${t.customerId} is not null`),
    uniqueIndex('compare_lists_guest_id_key')
      .on(t.guestId)
      .where(sql`${t.guestId} is not null`),
    check(
      'compare_lists_one_owner',
      sql`num_nonnulls(${t.customerId}, ${t.guestId}) = 1`,
    ),
  ],
);

export const compareItems = table(
  'compare_items',
  {
    compareListId: uuid()
      .notNull()
      .references(() => compareLists.id, { onDelete: 'cascade' }),
    productId: uuid()
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    sortOrder: integer().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.compareListId, t.productId] }),
    index().on(t.productId),
    check(
      'compare_items_sort_order_check',
      sql`${t.sortOrder} between 1 and 3`,
    ),
  ],
);

/** Re-viewing updates `viewed_at` and increments `view_count`. */
export const recentlyViewed = table(
  'recently_viewed',
  {
    id: id(),
    customerId: uuid().references(() => customers.id, { onDelete: 'cascade' }),
    guestId: uuid().references(() => guestIdentities.id, {
      onDelete: 'cascade',
    }),
    productId: uuid()
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    viewedAt: timestamptz().notNull().defaultNow(),
    viewCount: integer().notNull().default(1),
  },
  (t) => [
    uniqueIndex('recently_viewed_customer_product_key')
      .on(t.customerId, t.productId)
      .where(sql`${t.customerId} is not null`),
    uniqueIndex('recently_viewed_guest_product_key')
      .on(t.guestId, t.productId)
      .where(sql`${t.guestId} is not null`),
    index().on(t.customerId, t.viewedAt.desc()),
    index().on(t.guestId, t.viewedAt.desc()),
    index().on(t.productId),
    check(
      'recently_viewed_one_owner',
      sql`num_nonnulls(${t.customerId}, ${t.guestId}) = 1`,
    ),
    check('recently_viewed_count_check', sql`${t.viewCount} >= 1`),
  ],
);
