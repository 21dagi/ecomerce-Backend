import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  index,
  integer,
  numeric,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  createdAt,
  id,
  money,
  timestamptz,
  tsvector,
  updatedAt,
} from './_columns.js';
import { table } from './_table.js';
import {
  attributeType,
  productCondition,
  productStatus,
  termStatus,
} from './enums.js';
import { staffUsers } from './identity.schema.js';
import { mediaFiles } from './operations.schema.js';

// docs/db/03-catalog.md. A product is assembled from these tables, never
// from one JSON blob.

/**
 * SKUs are unique across products and variants together. Insert the registry
 * row in the same transaction as the product or variant.
 */
export const skuRegistry = table(
  'sku_registry',
  {
    sku: text().primaryKey(),
    ownerKind: text().notNull(),
    ownerId: uuid().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex().on(t.ownerKind, t.ownerId),
    check(
      'sku_registry_owner_kind_check',
      sql`${t.ownerKind} in ('product', 'variant')`,
    ),
  ],
);

export const brands = table(
  'brands',
  {
    id: id(),
    name: text().notNull(),
    nameAm: text(),
    nameOm: text(),
    slug: text().notNull().unique(),
    logoMediaId: uuid().references(() => mediaFiles.id, {
      onDelete: 'set null',
    }),
    logoUrl: text(),
    website: text(),
    country: text(),
    description: text(),
    status: termStatus().notNull().default('active'),
    featured: boolean().notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index().on(t.status),
    index().on(t.featured),
    index('brands_name_trgm_idx').using('gin', sql`${t.name} gin_trgm_ops`),
  ],
);

/** Deleting a category clears it from products and from child categories. */
export const categories = table(
  'categories',
  {
    id: id(),
    parentId: uuid().references((): AnyPgColumn => categories.id, {
      onDelete: 'set null',
    }),
    name: text().notNull(),
    nameAm: text(),
    nameOm: text(),
    shortLabel: text(),
    slug: text().notNull().unique(),
    description: text(),
    featuredImageMediaId: uuid().references(() => mediaFiles.id, {
      onDelete: 'set null',
    }),
    featuredTitle: text(),
    featuredHref: text(),
    status: termStatus().notNull().default('active'),
    sortOrder: integer().notNull().default(0),
    /** Time to finish an order. Null uses the parent category, then the store. */
    paymentMinutes: integer(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index().on(t.parentId),
    index().on(t.status, t.sortOrder),
    check('categories_not_own_parent', sql`${t.parentId} <> ${t.id}`),
    check('categories_payment_minutes_check', sql`${t.paymentMinutes} > 0`),
  ],
);

/** Mega-menu entries that catalog staff edit without a deploy. */
export const categoryNavItems = table(
  'category_nav_items',
  {
    id: id(),
    categoryId: uuid()
      .notNull()
      .references(() => categories.id, { onDelete: 'cascade' }),
    kind: text().notNull(),
    /** Used by `section_item`. */
    sectionTitle: text(),
    label: text().notNull(),
    blurb: text(),
    /** Search query or href. */
    query: text(),
    href: text(),
    imageMediaId: uuid().references(() => mediaFiles.id, {
      onDelete: 'set null',
    }),
    brandId: uuid().references(() => brands.id, { onDelete: 'set null' }),
    sortOrder: integer().notNull().default(0),
    isActive: boolean().notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index().on(t.categoryId, t.kind, t.sortOrder),
    check(
      'category_nav_items_kind_check',
      sql`${t.kind} in ('child', 'recommended', 'brand', 'section_item')`,
    ),
  ],
);

/** Reusable specifications such as Memory, Wi-Fi or Capacity. */
export const attributes = table('attributes', {
  id: id(),
  name: text().notNull(),
  nameAm: text(),
  slug: text().notNull().unique(),
  type: attributeType().notNull(),
  unit: text(),
  required: boolean().notNull().default(false),
  /** Shoppers can filter by it. */
  filterable: boolean().notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const attributeOptions = table(
  'attribute_options',
  {
    id: id(),
    attributeId: uuid()
      .notNull()
      .references(() => attributes.id, { onDelete: 'cascade' }),
    value: text().notNull(),
    sortOrder: integer().notNull().default(0),
  },
  (t) => [uniqueIndex().on(t.attributeId, t.value)],
);

/** The attributes the product form shows for a category, in order. */
export const categoryAttributes = table(
  'category_attributes',
  {
    categoryId: uuid()
      .notNull()
      .references(() => categories.id, { onDelete: 'cascade' }),
    attributeId: uuid()
      .notNull()
      .references(() => attributes.id, { onDelete: 'cascade' }),
    sortOrder: integer().notNull().default(0),
    /** Overrides `attributes.required` for this category. */
    requiredOverride: boolean(),
  },
  (t) => [
    primaryKey({ columns: [t.categoryId, t.attributeId] }),
    index().on(t.attributeId),
  ],
);

/**
 * Rating, review count and sold count are not columns here: they live on
 * `product_rating_stats` and `product_sales_stats`. Lock this row (or the
 * variant row) when reserving stock.
 */
export const products = table(
  'products',
  {
    id: id(),
    name: text().notNull(),
    nameAm: text(),
    slug: text().notNull().unique(),
    sku: text().notNull().unique(),
    barcode: text(),
    brandId: uuid().references(() => brands.id, { onDelete: 'set null' }),
    categoryId: uuid().references(() => categories.id, {
      onDelete: 'set null',
    }),
    status: productStatus().notNull().default('draft'),
    condition: productCondition().notNull().default('New'),
    featured: boolean().notNull().default(false),
    badge: text(),
    shortDescription: text(),
    description: text(),
    priceEtb: money().notNull(),
    /** 0 means not on sale. */
    compareEtb: money().notNull().default('0'),
    /** Admin only, never public. */
    costEtb: money(),
    /** On-hand quantity, used when the product has no variants. */
    stockQty: integer().notNull().default(0),
    reservedQty: integer().notNull().default(0),
    lowStockAt: integer().notNull().default(3),
    allowBackorder: boolean().notNull().default(false),
    /** True: checkout refuses pay on delivery for any order with this product. */
    prepayOnly: boolean().notNull().default(false),
    /** Show on the product card how many people looked at it. */
    showViewers: boolean().notNull().default(false),
    /** Buyers can ask for a refund after delivery. */
    refundable: boolean().notNull().default(false),
    warrantyMonths: integer().notNull().default(0),
    weightKg: numeric({ precision: 8, scale: 3, mode: 'string' }),
    lengthCm: numeric({ precision: 8, scale: 2, mode: 'string' }),
    widthCm: numeric({ precision: 8, scale: 2, mode: 'string' }),
    heightCm: numeric({ precision: 8, scale: 2, mode: 'string' }),
    publishedAt: timestamptz(),
    // 'simple' config: there is no Amharic stemmer and SKUs must match
    // literally.
    searchVector: tsvector()
      .notNull()
      .generatedAlwaysAs(
        sql`setweight(to_tsvector('simple', coalesce(name, '')), 'A') || setweight(to_tsvector('simple', coalesce(sku, '')), 'A') || setweight(to_tsvector('simple', coalesce(short_description, '')), 'B') || setweight(to_tsvector('simple', coalesce(description, '')), 'C')`,
      ),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index().on(t.status, t.categoryId),
    index().on(t.brandId),
    index().on(t.featured, t.status),
    index().on(t.status, t.publishedAt),
    index('products_search_vector_index').using('gin', t.searchVector),
    index('products_name_trgm_idx').using('gin', sql`${t.name} gin_trgm_ops`),
    index('products_sku_trgm_idx').using('gin', sql`${t.sku} gin_trgm_ops`),
    index().on(t.priceEtb),
    check('products_price_check', sql`${t.priceEtb} >= 0`),
    check(
      'products_compare_check',
      sql`${t.compareEtb} = 0 or ${t.compareEtb} > ${t.priceEtb}`,
    ),
    check('products_cost_check', sql`${t.costEtb} >= 0`),
    check('products_stock_check', sql`${t.stockQty} >= 0`),
    check('products_reserved_check', sql`${t.reservedQty} >= 0`),
    check('products_low_stock_check', sql`${t.lowStockAt} >= 0`),
    check('products_warranty_check', sql`${t.warrantyMonths} >= 0`),
    check('products_badge_length', sql`char_length(${t.badge}) <= 24`),
  ],
);

/** The lowest `sort_order` is the main image. */
export const productImages = table(
  'product_images',
  {
    id: id(),
    productId: uuid()
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    mediaId: uuid()
      .notNull()
      .references(() => mediaFiles.id),
    /** Public URL cache. */
    url: text().notNull(),
    alt: text(),
    sortOrder: integer().notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.productId, t.sortOrder), index().on(t.mediaId)],
);

/**
 * One value per product and attribute, stored as text and checked against
 * `attributes.type` by the API.
 */
export const productAttributeValues = table(
  'product_attribute_values',
  {
    productId: uuid()
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    attributeId: uuid()
      .notNull()
      .references(() => attributes.id),
    value: text().notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.productId, t.attributeId] }),
    index().on(t.attributeId, t.value),
  ],
);

/** Specifications that are not shared attributes. */
export const productExtraSpecs = table(
  'product_extra_specs',
  {
    id: id(),
    productId: uuid()
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    label: text().notNull(),
    value: text().notNull(),
    sortOrder: integer().notNull().default(0),
  },
  (t) => [index().on(t.productId, t.sortOrder)],
);

/** "In the box". */
export const productAccessories = table(
  'product_accessories',
  {
    id: id(),
    productId: uuid()
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    label: text().notNull(),
    sortOrder: integer().notNull().default(0),
  },
  (t) => [index().on(t.productId, t.sortOrder)],
);

export const productTags = table(
  'product_tags',
  {
    productId: uuid()
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    tag: text().notNull(),
  },
  (t) => [primaryKey({ columns: [t.productId, t.tag] }), index().on(t.tag)],
);

/** Sell price is the product price plus `extra_etb` (may be negative). */
export const productVariants = table(
  'product_variants',
  {
    id: id(),
    productId: uuid()
      .notNull()
      .references(() => products.id),
    name: text().notNull(),
    sku: text().notNull().unique(),
    extraEtb: money().notNull().default('0'),
    stockQty: integer().notNull().default(0),
    reservedQty: integer().notNull().default(0),
    isActive: boolean().notNull().default(true),
    sortOrder: integer().notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index().on(t.productId),
    check('product_variants_stock_check', sql`${t.stockQty} >= 0`),
    check('product_variants_reserved_check', sql`${t.reservedQty} >= 0`),
  ],
);

/** Every price change. Order lines still snapshot the price charged. */
export const productPriceHistory = table(
  'product_price_history',
  {
    id: id(),
    productId: uuid()
      .notNull()
      .references(() => products.id),
    variantId: uuid().references(() => productVariants.id),
    priceEtb: money().notNull(),
    compareEtb: money().notNull().default('0'),
    costEtb: money(),
    staffUserId: uuid().references(() => staffUsers.id),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.productId, t.createdAt), index().on(t.variantId)],
);
