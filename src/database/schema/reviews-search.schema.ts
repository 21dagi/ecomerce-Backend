import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, id, timestamptz, updatedAt } from './_columns.js';
import { table } from './_table.js';
import { products } from './catalog.schema.js';
import { listingEventName, localeCode, reviewStatus } from './enums.js';
import { customers, guestIdentities, staffUsers } from './identity.schema.js';
import { orderItems, orders } from './orders.schema.js';

// docs/db/08-reviews-search-recommendations.md. Stats tables are caches that
// a job can rebuild from the source rows.

/**
 * The storefront shows only published reviews. One review per account per
 * product, and one per phone per product for guests.
 */
export const reviews = table(
  'reviews',
  {
    id: id(),
    productId: uuid()
      .notNull()
      .references(() => products.id),
    customerId: uuid().references(() => customers.id, {
      onDelete: 'set null',
    }),
    orderId: uuid().references(() => orders.id),
    orderItemId: uuid().references(() => orderItems.id),
    /** Snapshot shown on the product page. */
    customerName: text().notNull(),
    /** Proves the purchase. Never public. */
    phone: text(),
    rating: integer().notNull(),
    title: text(),
    /** Null: only stars. */
    comment: text(),
    verifiedPurchase: boolean().notNull().default(false),
    status: reviewStatus().notNull().default('published'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index().on(t.productId, t.status, t.createdAt),
    index().on(t.customerId),
    uniqueIndex('reviews_customer_product_key')
      .on(t.customerId, t.productId)
      .where(sql`${t.customerId} is not null`),
    uniqueIndex('reviews_guest_phone_product_key')
      .on(t.phone, t.productId)
      .where(sql`${t.customerId} is null and ${t.phone} is not null`),
    check('reviews_rating_check', sql`${t.rating} between 1 and 5`),
  ],
);

/** When to ask a buyer again to rate a delivered order they put off. */
export const reviewPrompts = table(
  'review_prompts',
  {
    orderId: uuid()
      .primaryKey()
      .references(() => orders.id, { onDelete: 'cascade' }),
    timesClosed: integer().notNull().default(0),
    /** Null: do not ask again. */
    nextAt: timestamptz(),
    updatedAt: updatedAt(),
  },
  (t) => [check('review_prompts_closed_check', sql`${t.timesClosed} >= 0`)],
);

/**
 * Different people who opened the product page in the last 7 days. Counted in
 * Redis and saved here by the worker.
 */
export const productViewStats = table(
  'product_view_stats',
  {
    productId: uuid()
      .primaryKey()
      .references(() => products.id, { onDelete: 'cascade' }),
    viewers: integer().notNull().default(0),
    updatedAt: updatedAt(),
  },
  (t) => [
    index().on(t.updatedAt),
    check('product_view_stats_viewers_check', sql`${t.viewers} >= 0`),
  ],
);

export const reviewModerationEvents = table(
  'review_moderation_events',
  {
    id: id(),
    reviewId: uuid()
      .notNull()
      .references(() => reviews.id),
    fromStatus: reviewStatus().notNull(),
    toStatus: reviewStatus().notNull(),
    staffUserId: uuid()
      .notNull()
      .references(() => staffUsers.id),
    note: text(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.reviewId, t.createdAt)],
);

/** Published reviews only. Rebuilt when a review is published, hidden or edited. */
export const productRatingStats = table(
  'product_rating_stats',
  {
    productId: uuid()
      .primaryKey()
      .references(() => products.id, { onDelete: 'cascade' }),
    ratingAvg: numeric({ precision: 3, scale: 2, mode: 'string' })
      .notNull()
      .default('0'),
    ratingCount: integer().notNull().default(0),
    rating1: integer().notNull().default(0),
    rating2: integer().notNull().default(0),
    rating3: integer().notNull().default(0),
    rating4: integer().notNull().default(0),
    rating5: integer().notNull().default(0),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.ratingAvg)],
);

/** Paid lines on orders that were not cancelled. */
export const productSalesStats = table(
  'product_sales_stats',
  {
    productId: uuid()
      .primaryKey()
      .references(() => products.id, { onDelete: 'cascade' }),
    soldQty: integer().notNull().default(0),
    orderCount: integer().notNull().default(0),
    lastSoldAt: timestamptz(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.soldQty)],
);

/** Recent searches for autocomplete, and a longer trail for recommendations. */
export const searchQueries = table(
  'search_queries',
  {
    id: id(),
    customerId: uuid().references(() => customers.id, {
      onDelete: 'set null',
    }),
    guestId: uuid().references(() => guestIdentities.id, {
      onDelete: 'set null',
    }),
    sessionKey: text(),
    /** Original text. */
    query: text().notNull(),
    /** Lowercased and trimmed. */
    queryNormalized: text().notNull(),
    resultCount: integer(),
    clickedProductId: uuid().references(() => products.id, {
      onDelete: 'set null',
    }),
    /** Category, brands, price, stock, sort. */
    filters: jsonb().$type<Record<string, unknown>>(),
    locale: localeCode(),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.customerId, t.createdAt.desc()),
    index().on(t.guestId, t.createdAt.desc()),
    index().on(t.queryNormalized),
    index().on(t.createdAt),
  ],
);

/** Trending searches. Staff can pin a term. */
export const searchTermStats = table(
  'search_term_stats',
  {
    queryNormalized: text().primaryKey(),
    displayQuery: text().notNull(),
    searchCount: integer().notNull().default(0),
    clickCount: integer().notNull().default(0),
    lastSearchedAt: timestamptz(),
    isPinned: boolean().notNull().default(false),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.searchCount.desc()), index().on(t.isPinned)],
);

/** Rotating placeholder hints in the header search box. */
export const searchHints = table(
  'search_hints',
  {
    id: id(),
    text: text().notNull(),
    locale: localeCode().notNull().default('en'),
    sortOrder: integer().notNull().default(0),
    isActive: boolean().notNull().default(true),
  },
  (t) => [index().on(t.locale, t.isActive, t.sortOrder)],
);

/**
 * Storefront analytics events. Grows quickly: partition by month when volume
 * requires it and keep at least 90 days hot.
 */
export const listingEvents = table(
  'listing_events',
  {
    id: id(),
    eventName: listingEventName().notNull(),
    productId: uuid().references(() => products.id, { onDelete: 'set null' }),
    customerId: uuid(),
    guestId: uuid(),
    sessionKey: text(),
    query: text(),
    /** home, search, related, more_to_love, featured. */
    placement: text(),
    payload: jsonb().$type<Record<string, unknown>>(),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.productId, t.eventName, t.createdAt),
    index().on(t.customerId, t.createdAt),
    index().on(t.guestId, t.createdAt),
    index().on(t.createdAt),
  ],
);

/** "Also viewed" and "More to love" scores. */
export const productAffinity = table(
  'product_affinity',
  {
    productId: uuid()
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    relatedProductId: uuid()
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    score: numeric({ precision: 8, scale: 4, mode: 'string' }).notNull(),
    reason: text().notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.productId, t.relatedProductId] }),
    index().on(t.productId, t.score.desc()),
    index().on(t.relatedProductId),
    check(
      'product_affinity_not_self',
      sql`${t.productId} <> ${t.relatedProductId}`,
    ),
    check(
      'product_affinity_reason_check',
      sql`${t.reason} in ('same_category', 'co_view', 'co_purchase', 'staff_pin')`,
    ),
  ],
);

/** Which recommended product was shown, and whether it was clicked or added. */
export const recommendationImpressions = table(
  'recommendation_impressions',
  {
    id: id(),
    customerId: uuid(),
    guestId: uuid(),
    /** The product being viewed, if any. */
    sourceProductId: uuid(),
    recommendedProductId: uuid()
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    /** related, more_to_love, featured_for_you, search. */
    slot: text().notNull(),
    clicked: boolean().notNull().default(false),
    addedToCart: boolean().notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.recommendedProductId, t.createdAt),
    index().on(t.createdAt),
  ],
);
