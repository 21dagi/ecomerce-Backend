import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  ne,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import type { Database, Transaction } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import {
  attributes,
  brands,
  categories,
  categoryAttributes,
  dailyProductSalesRollups,
  orderItems,
  productAccessories,
  productAttributeValues,
  productExtraSpecs,
  productImages,
  productPriceHistory,
  productRatingStats,
  productSalesStats,
  productTags,
  productVariants,
  productViewStats,
  products,
  quoteItems,
  reviews,
  skuRegistry,
  stockMovements,
  stockReservations,
  warrantyUnits,
} from '../../database/schema/index.js';
import { compareMoney } from '../../common/money/etb.js';
import {
  localizedName,
  parseCatalogLocale,
  type CatalogLocale,
} from './catalog-locale.js';
import { recordCatalogWrite, type CatalogWriteMeta } from './catalog-write.js';
import { newestDealOrder } from './hot-deals.rank.js';
import { slugify } from './slug.js';

/** Match a public spec filter against bound attributes or free-form extra specs. */
export function publicAttributeFilterSql(
  productId: typeof products.id,
  attribute: PublicAttributeFilter,
): SQL {
  const slug = attribute.slug.toLowerCase();
  const values = sql.join(
    attribute.values.map((value) => sql`${value}`),
    sql`, `,
  );
  return sql`(
    exists (
      select 1 from product_attribute_values pav
      inner join attributes a on a.id = pav.attribute_id
      where pav.product_id = ${productId}
        and (a.slug = ${attribute.slug} or lower(a.name) = ${slug})
        and pav.value in (${values})
    )
    or exists (
      select 1 from product_extra_specs pes
      where pes.product_id = ${productId}
        and (
          lower(pes.label) = ${slug}
          or regexp_replace(lower(pes.label), '[^a-z0-9]+', '-', 'g') = ${slug}
        )
        and pes.value in (${values})
    )
  )`;
}

/** Combined rating and sold-count rank used by the default catalog listing. */
export function popularScoreSql() {
  return sql`(
    coalesce(${productRatingStats.ratingAvg}, 0)::float * 12
    + ln(1 + coalesce(${productSalesStats.soldQty}, 0)) * 6
  )`;
}

export type ProductRow = typeof products.$inferSelect;
export type VariantRow = typeof productVariants.$inferSelect;

export type ProductImageAdmin = { mediaId: string; url: string; alt: string };
export type ProductVariantAdmin = {
  id: string;
  name: string;
  sku: string;
  extraEtb: string;
  stockQty: number;
  reservedQty: number;
  active: boolean;
};

/** Fewer than this looks empty, so nothing is shown. */
const MIN_VIEWERS_SHOWN = 5;

export type ProductAdmin = {
  id: string;
  name: string;
  slug: string;
  sku: string;
  barcode: string;
  brandId: string | null;
  categoryId: string | null;
  status: ProductRow['status'];
  condition: ProductRow['condition'];
  featured: boolean;
  badge: string;
  shortDescription: string;
  description: string;
  priceEtb: string;
  compareEtb: string;
  costEtb: string | null;
  stockQty: number;
  reservedQty: number;
  lowStockAt: number;
  allowBackorder: boolean;
  prepayOnly: boolean;
  showViewers: boolean;
  refundable: boolean;
  warrantyMonths: number;
  weightKg: string | null;
  lengthCm: string | null;
  widthCm: string | null;
  heightCm: string | null;
  images: string[];
  imageFiles: ProductImageAdmin[];
  values: Record<string, string>;
  extraSpecs: { id: string; label: string; value: string }[];
  accessories: string[];
  tags: string[];
  variants: ProductVariantAdmin[];
  updatedAt: string;
};

export type ProductWrite = {
  name: string;
  slug: string;
  sku: string;
  barcode: string | null;
  brandId: string | null;
  categoryId: string | null;
  status: ProductRow['status'];
  condition: ProductRow['condition'];
  featured: boolean;
  badge: string | null;
  shortDescription: string | null;
  description: string | null;
  priceEtb: string;
  compareEtb: string;
  costEtb: string | null;
  stockQty: number;
  lowStockAt: number;
  allowBackorder: boolean;
  prepayOnly: boolean;
  showViewers: boolean;
  refundable: boolean;
  warrantyMonths: number;
  weightKg: string | null;
  lengthCm: string | null;
  widthCm: string | null;
  heightCm: string | null;
  publishedAt: Date | null;
};

export type ChildrenWrite = {
  images: { mediaId: string; url: string; alt: string | null }[];
  values: { attributeId: string; value: string }[];
  extraSpecs: { label: string; value: string }[];
  accessories: string[];
  tags: string[];
};

export type ProductPriceLock = {
  id: string;
  name: string;
  status: ProductRow['status'];
  priceEtb: string;
  compareEtb: string;
  costEtb: string | null;
  variants: { extraEtb: string; active: boolean }[];
};

export type PublicProductSort =
  | 'relevance'
  | 'recommended'
  | 'newest'
  | 'price_asc'
  | 'price_desc'
  | 'top_rated'
  | 'popular'
  | 'newest_deal';

export type PublicAttributeFilter = {
  slug: string;
  values: string[];
};

export type PublicProductQuery = {
  q?: string;
  category?: string;
  brands?: string[];
  minPrice?: string;
  maxPrice?: string;
  inStock?: boolean;
  requireAvailableStock?: boolean;
  featured?: boolean;
  onSale?: boolean;
  condition?: 'New' | 'Refurbished' | 'Used';
  ids?: string[];
  attributes?: PublicAttributeFilter[];
  locale?: 'en' | 'am' | 'om';
  sort: PublicProductSort;
  page: number;
  limit: number;
};

export type PublicFilterAttribute = {
  id: string;
  name: string;
  slug: string;
  type: string;
  unit: string;
  values: string[];
  counts: Record<string, number>;
};

export type PublicProduct = {
  id: string;
  slug: string;
  name: string;
  brand: string;
  category: string;
  priceEtb: string;
  originalPriceEtb: string;
  stockQty: number;
  isInStock: boolean;
  warrantyMonths: number;
  condition: 'New' | 'Refurbished' | 'Used';
  badge: string | null;
  description: string;
  shortDescription: string;
  image: string;
  gallery: string[];
  specs: { label: string; value: string }[];
  includedAccessories: string[];
  sku: string;
  rating: number;
  reviewCount: number;
  soldCount: number;
  /** People in the last 7 days. Null: not shown. */
  viewers: number | null;
  featured: boolean;
  variants: {
    id: string;
    name: string;
    sku: string;
    extraEtb: string;
    stockQty: number;
    active: boolean;
  }[];
};

type PublicProductJoin = {
  row: ProductRow;
  brandName: string | null;
  brandNameAm: string | null;
  brandNameOm: string | null;
  brandStatus: string | null;
  categoryName: string | null;
  categoryNameAm: string | null;
  categoryNameOm: string | null;
  categoryId: string | null;
};

@Injectable()
export class ProductsRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  transaction<T>(fn: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.db.transaction(fn);
  }

  /** Compact list for brand/category bind dialogs. */
  async listForBind() {
    const rows = await this.db
      .select({
        id: products.id,
        name: products.name,
        sku: products.sku,
        brandId: products.brandId,
        categoryId: products.categoryId,
      })
      .from(products)
      .orderBy(products.name);
    if (rows.length === 0) return [];

    const images = await this.db
      .select({
        productId: productImages.productId,
        url: productImages.url,
        sortOrder: productImages.sortOrder,
      })
      .from(productImages)
      .where(
        inArray(
          productImages.productId,
          rows.map((row) => row.id),
        ),
      )
      .orderBy(asc(productImages.sortOrder));

    const firstImage = new Map<string, string>();
    for (const image of images) {
      if (!firstImage.has(image.productId))
        firstImage.set(image.productId, image.url);
    }

    return rows.map((row) => ({
      ...row,
      images: firstImage.has(row.id) ? [firstImage.get(row.id)!] : [],
    }));
  }

  async listAdmin(): Promise<ProductAdmin[]> {
    const rows = await this.db
      .select()
      .from(products)
      .orderBy(desc(products.updatedAt), products.name);
    return this.hydrate(rows);
  }

  async findAdmin(id: string): Promise<ProductAdmin | null> {
    const [row] = await this.db
      .select()
      .from(products)
      .where(eq(products.id, id))
      .limit(1);
    if (!row) return null;
    const [admin] = await this.hydrate([row]);
    return admin ?? null;
  }

  async findById(
    id: string,
    db: Database | Transaction = this.db,
  ): Promise<ProductRow | null> {
    const [row] = await db
      .select()
      .from(products)
      .where(eq(products.id, id))
      .limit(1);
    return row ?? null;
  }

  async findBySlug(slug: string, exceptId?: string) {
    const [row] = await this.db
      .select({ id: products.id })
      .from(products)
      .where(
        exceptId
          ? and(eq(products.slug, slug), ne(products.id, exceptId))
          : eq(products.slug, slug),
      )
      .limit(1);
    return row ?? null;
  }

  async findSku(
    sku: string,
    exceptOwnerId?: string,
    db: Database | Transaction = this.db,
  ) {
    const [row] = await db
      .select()
      .from(skuRegistry)
      .where(eq(skuRegistry.sku, sku))
      .limit(1);
    if (!row) return null;
    if (exceptOwnerId && row.ownerId === exceptOwnerId) return null;
    return row;
  }

  async listSkus(): Promise<string[]> {
    const rows = await this.db
      .select({ sku: skuRegistry.sku })
      .from(skuRegistry);
    return rows.map((row) => row.sku);
  }

  async insert(
    tx: Transaction,
    write: ProductWrite,
    id?: string,
  ): Promise<ProductRow> {
    const [row] = await tx
      .insert(products)
      .values({ id, ...write })
      .returning();
    await tx.insert(skuRegistry).values({
      sku: write.sku,
      ownerKind: 'product',
      ownerId: row.id,
    });
    return row;
  }

  async update(
    tx: Transaction,
    id: string,
    write: ProductWrite,
    previousSku: string,
  ): Promise<ProductRow> {
    const [row] = await tx
      .update(products)
      .set({ ...write, updatedAt: new Date() })
      .where(eq(products.id, id))
      .returning();
    if (previousSku !== write.sku) {
      await tx.delete(skuRegistry).where(eq(skuRegistry.sku, previousSku));
      await tx.insert(skuRegistry).values({
        sku: write.sku,
        ownerKind: 'product',
        ownerId: id,
      });
    }
    return row;
  }

  async replaceChildren(
    tx: Transaction,
    productId: string,
    children: ChildrenWrite,
  ) {
    await tx
      .delete(productImages)
      .where(eq(productImages.productId, productId));
    await tx
      .delete(productAttributeValues)
      .where(eq(productAttributeValues.productId, productId));
    await tx
      .delete(productExtraSpecs)
      .where(eq(productExtraSpecs.productId, productId));
    await tx
      .delete(productAccessories)
      .where(eq(productAccessories.productId, productId));
    await tx.delete(productTags).where(eq(productTags.productId, productId));

    if (children.images.length > 0) {
      await tx.insert(productImages).values(
        children.images.map((image, index) => ({
          productId,
          mediaId: image.mediaId,
          url: image.url,
          alt: image.alt,
          sortOrder: index,
        })),
      );
    }
    if (children.values.length > 0) {
      await tx.insert(productAttributeValues).values(
        children.values.map((entry) => ({
          productId,
          attributeId: entry.attributeId,
          value: entry.value,
        })),
      );
    }
    if (children.extraSpecs.length > 0) {
      await tx.insert(productExtraSpecs).values(
        children.extraSpecs.map((spec, index) => ({
          productId,
          label: spec.label,
          value: spec.value,
          sortOrder: index,
        })),
      );
    }
    if (children.accessories.length > 0) {
      await tx.insert(productAccessories).values(
        children.accessories.map((label, index) => ({
          productId,
          label,
          sortOrder: index,
        })),
      );
    }
    if (children.tags.length > 0) {
      await tx
        .insert(productTags)
        .values(children.tags.map((tag) => ({ productId, tag })));
    }
  }

  listVariants(tx: Transaction, productId: string) {
    return tx
      .select()
      .from(productVariants)
      .where(eq(productVariants.productId, productId))
      .orderBy(asc(productVariants.sortOrder));
  }

  async insertVariant(
    tx: Transaction,
    input: {
      productId: string;
      name: string;
      sku: string;
      extraEtb: string;
      isActive: boolean;
      sortOrder: number;
    },
  ) {
    const [row] = await tx
      .insert(productVariants)
      .values({
        productId: input.productId,
        name: input.name,
        sku: input.sku,
        extraEtb: input.extraEtb,
        stockQty: 0,
        isActive: input.isActive,
        sortOrder: input.sortOrder,
      })
      .returning();
    await tx.insert(skuRegistry).values({
      sku: input.sku,
      ownerKind: 'variant',
      ownerId: row.id,
    });
    return row;
  }

  async updateVariant(
    tx: Transaction,
    id: string,
    input: {
      name: string;
      sku: string;
      extraEtb: string;
      isActive: boolean;
      sortOrder: number;
    },
    previousSku: string,
  ) {
    await tx
      .update(productVariants)
      .set({
        name: input.name,
        sku: input.sku,
        extraEtb: input.extraEtb,
        isActive: input.isActive,
        sortOrder: input.sortOrder,
        updatedAt: new Date(),
      })
      .where(eq(productVariants.id, id));
    if (previousSku !== input.sku) {
      await tx.delete(skuRegistry).where(eq(skuRegistry.sku, previousSku));
      await tx.insert(skuRegistry).values({
        sku: input.sku,
        ownerKind: 'variant',
        ownerId: id,
      });
    }
  }

  async deleteVariant(tx: Transaction, id: string, sku: string) {
    await tx.delete(stockMovements).where(eq(stockMovements.variantId, id));
    await tx
      .delete(stockReservations)
      .where(eq(stockReservations.variantId, id));
    await tx
      .update(productPriceHistory)
      .set({ variantId: null })
      .where(eq(productPriceHistory.variantId, id));
    await tx.delete(skuRegistry).where(eq(skuRegistry.sku, sku));
    await tx.delete(productVariants).where(eq(productVariants.id, id));
  }

  async variantIsReferenced(tx: Transaction, id: string) {
    const [order] = await tx
      .select({ id: orderItems.id })
      .from(orderItems)
      .where(eq(orderItems.variantId, id))
      .limit(1);
    if (order) return true;
    const [received] = await tx
      .select({ id: stockMovements.id })
      .from(stockMovements)
      .where(
        and(
          eq(stockMovements.variantId, id),
          isNotNull(stockMovements.receiptId),
        ),
      )
      .limit(1);
    return Boolean(received);
  }

  async lockForPricing(
    tx: Transaction,
    id: string,
  ): Promise<ProductPriceLock | null> {
    await tx.execute(sql`select id from products where id = ${id} for update`);
    const [row] = await tx
      .select({
        id: products.id,
        name: products.name,
        status: products.status,
        priceEtb: products.priceEtb,
        compareEtb: products.compareEtb,
        costEtb: products.costEtb,
      })
      .from(products)
      .where(eq(products.id, id))
      .limit(1);
    if (!row) return null;
    const variants = await tx
      .select({
        extraEtb: productVariants.extraEtb,
        active: productVariants.isActive,
      })
      .from(productVariants)
      .where(eq(productVariants.productId, id));
    return { ...row, variants };
  }

  async updatePrices(
    tx: Transaction,
    id: string,
    input: { priceEtb: string; compareEtb: string; costEtb: string | null },
  ) {
    await tx
      .update(products)
      .set({
        priceEtb: input.priceEtb,
        compareEtb: input.compareEtb,
        costEtb: input.costEtb,
        updatedAt: new Date(),
      })
      .where(eq(products.id, id));
  }

  async writePriceHistory(
    tx: Transaction,
    input: {
      productId: string;
      priceEtb: string;
      compareEtb: string;
      costEtb: string | null;
      staffUserId: string;
    },
  ) {
    await tx.insert(productPriceHistory).values(input);
  }

  async recordWrite(
    tx: Transaction,
    meta: CatalogWriteMeta,
    change: {
      entity: 'product';
      id: string;
      action: 'created' | 'updated' | 'deleted';
    },
    snapshot: {
      before?: Record<string, unknown> | null;
      after?: Record<string, unknown> | null;
    },
  ) {
    await recordCatalogWrite(tx, meta, change, snapshot);
  }

  async mustArchive(id: string) {
    const checks = [
      this.db
        .select({ id: orderItems.id })
        .from(orderItems)
        .where(eq(orderItems.productId, id))
        .limit(1),
      this.db
        .select({ id: reviews.id })
        .from(reviews)
        .where(eq(reviews.productId, id))
        .limit(1),
      this.db
        .select({ id: quoteItems.id })
        .from(quoteItems)
        .where(eq(quoteItems.productId, id))
        .limit(1),
      this.db
        .select({ id: warrantyUnits.id })
        .from(warrantyUnits)
        .where(eq(warrantyUnits.productId, id))
        .limit(1),
      this.db
        .select({ productId: productSalesStats.productId })
        .from(productSalesStats)
        .where(
          and(
            eq(productSalesStats.productId, id),
            sql`${productSalesStats.soldQty} > 0`,
          ),
        )
        .limit(1),
      this.db
        .select({ productId: dailyProductSalesRollups.productId })
        .from(dailyProductSalesRollups)
        .where(eq(dailyProductSalesRollups.productId, id))
        .limit(1),
      // A restock receipt must keep pointing at what was received.
      this.db
        .select({ id: stockMovements.id })
        .from(stockMovements)
        .where(
          and(
            eq(stockMovements.productId, id),
            isNotNull(stockMovements.receiptId),
          ),
        )
        .limit(1),
    ];
    const results = await Promise.all(checks);
    return results.some((rows) => rows.length > 0);
  }

  async archive(
    tx: Transaction,
    id: string,
    meta: CatalogWriteMeta,
    before: ProductRow,
  ) {
    await tx
      .update(products)
      .set({ status: 'archived', updatedAt: new Date() })
      .where(eq(products.id, id));
    await this.recordWrite(
      tx,
      meta,
      { entity: 'product', id, action: 'updated' },
      { before: { status: before.status }, after: { status: 'archived' } },
    );
  }

  async hardDelete(tx: Transaction, id: string) {
    const variants = await this.listVariants(tx, id);
    await tx.delete(stockMovements).where(eq(stockMovements.productId, id));
    await tx
      .delete(stockReservations)
      .where(eq(stockReservations.productId, id));
    await tx
      .delete(productPriceHistory)
      .where(eq(productPriceHistory.productId, id));
    for (const variant of variants) {
      await tx.delete(skuRegistry).where(eq(skuRegistry.sku, variant.sku));
      await tx
        .delete(productVariants)
        .where(eq(productVariants.id, variant.id));
    }
    const [product] = await tx
      .select({ sku: products.sku })
      .from(products)
      .where(eq(products.id, id))
      .limit(1);
    if (product) {
      await tx.delete(skuRegistry).where(eq(skuRegistry.sku, product.sku));
    }
    await tx.delete(products).where(eq(products.id, id));
  }

  bind(
    field: 'brandId' | 'categoryId',
    termId: string,
    productIds: string[],
    meta: CatalogWriteMeta,
  ): Promise<void> {
    return this.db.transaction(async (tx) => {
      const selected = new Set(productIds);
      const current = await tx
        .select({
          id: products.id,
          brandId: products.brandId,
          categoryId: products.categoryId,
        })
        .from(products);

      const now = new Date();
      for (const product of current) {
        const bound = product[field] === termId;
        const shouldBind = selected.has(product.id);
        if (bound === shouldBind) continue;
        await tx
          .update(products)
          .set({
            [field]: shouldBind ? termId : null,
            updatedAt: now,
          })
          .where(eq(products.id, product.id));
      }

      await recordCatalogWrite(
        tx,
        meta,
        {
          entity: field === 'brandId' ? 'brand' : 'category',
          id: termId,
          action: 'bound',
        },
        { after: { productIds } },
      );
    });
  }

  async listPublic(
    query: PublicProductQuery,
  ): Promise<{ items: PublicProduct[]; total: number }> {
    const where = this.publicWhere(query);
    const [{ total }] = await this.db
      .select({ total: count() })
      .from(products)
      .leftJoin(brands, eq(products.brandId, brands.id))
      .leftJoin(categories, eq(products.categoryId, categories.id))
      .where(where);

    const order = this.publicOrder(query);
    const offset = query.ids?.length ? 0 : (query.page - 1) * query.limit;
    const limit = query.ids?.length ? query.ids.length : query.limit;

    const joined = await this.db
      .select({
        row: products,
        brandName: brands.name,
        brandNameAm: brands.nameAm,
        brandNameOm: brands.nameOm,
        brandStatus: brands.status,
        categoryName: categories.name,
        categoryNameAm: categories.nameAm,
        categoryNameOm: categories.nameOm,
        categoryId: categories.id,
      })
      .from(products)
      .leftJoin(brands, eq(products.brandId, brands.id))
      .leftJoin(categories, eq(products.categoryId, categories.id))
      .leftJoin(
        productRatingStats,
        eq(productRatingStats.productId, products.id),
      )
      .leftJoin(productSalesStats, eq(productSalesStats.productId, products.id))
      .where(where)
      .orderBy(...order)
      .limit(limit)
      .offset(offset);

    const items = await this.hydratePublic(joined, query.locale);
    if (query.ids?.length) {
      const byId = new Map(items.map((item) => [item.id, item]));
      return {
        items: query.ids.flatMap((id) => {
          const item = byId.get(id);
          return item ? [item] : [];
        }),
        total: items.length,
      };
    }
    return { items, total: Number(total) };
  }

  async listPublicByIds(
    ids: string[],
    locale?: PublicProductQuery['locale'],
  ): Promise<PublicProduct[]> {
    if (!ids.length) return [];
    const joined = await this.db
      .select({
        row: products,
        brandName: brands.name,
        brandNameAm: brands.nameAm,
        brandNameOm: brands.nameOm,
        brandStatus: brands.status,
        categoryName: categories.name,
        categoryNameAm: categories.nameAm,
        categoryNameOm: categories.nameOm,
        categoryId: categories.id,
      })
      .from(products)
      .leftJoin(brands, eq(products.brandId, brands.id))
      .leftJoin(categories, eq(products.categoryId, categories.id))
      .where(and(this.publicVisible(), inArray(products.id, ids)));
    const items = await this.hydratePublic(joined, locale);
    const byId = new Map(items.map((item) => [item.id, item]));
    return ids.flatMap((id) => {
      const item = byId.get(id);
      return item ? [item] : [];
    });
  }

  async listPublicFilters(category?: string): Promise<PublicFilterAttribute[]> {
    const joined = await this.db
      .select({
        productId: products.id,
        categoryId: products.categoryId,
        categoryName: categories.name,
        categorySlug: categories.slug,
        parentId: categories.parentId,
      })
      .from(products)
      .leftJoin(brands, eq(products.brandId, brands.id))
      .leftJoin(categories, eq(products.categoryId, categories.id))
      .where(this.publicVisible());

    const parentRows = await this.db
      .select({
        id: categories.id,
        name: categories.name,
        slug: categories.slug,
      })
      .from(categories);
    const parentById = new Map(parentRows.map((row) => [row.id, row]));

    const matched = joined.filter((row) => {
      if (!category) return true;
      if (row.categoryName === category || row.categorySlug === category) {
        return true;
      }
      const parent = row.parentId ? parentById.get(row.parentId) : undefined;
      return parent?.name === category || parent?.slug === category;
    });
    if (matched.length === 0) return [];

    const productIds = matched.map((row) => row.productId);
    const categoryIds = [
      ...new Set(
        matched
          .map((row) => row.categoryId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const parentIds = matched
      .map((row) => row.parentId)
      .filter((id): id is string => Boolean(id));
    const boundIds = [...new Set([...categoryIds, ...parentIds])];

    const [binds, catalogAttributes, values, extras] = await Promise.all([
      boundIds.length
        ? this.db
            .select()
            .from(categoryAttributes)
            .where(inArray(categoryAttributes.categoryId, boundIds))
        : Promise.resolve([]),
      this.db.select().from(attributes),
      this.db
        .select({
          attributeId: productAttributeValues.attributeId,
          productId: productAttributeValues.productId,
          value: productAttributeValues.value,
        })
        .from(productAttributeValues)
        .where(inArray(productAttributeValues.productId, productIds)),
      this.db
        .select({
          productId: productExtraSpecs.productId,
          label: productExtraSpecs.label,
          value: productExtraSpecs.value,
        })
        .from(productExtraSpecs)
        .where(inArray(productExtraSpecs.productId, productIds)),
    ]);

    const boundAttributeIds = new Set(binds.map((row) => row.attributeId));
    const bindOrder = new Map(
      binds.map((row) => [row.attributeId, row.sortOrder]),
    );
    const relevant = catalogAttributes
      .filter((attribute) => {
        if (attribute.slug === 'sku') return false;
        if (boundAttributeIds.size === 0) return attribute.filterable;
        return boundAttributeIds.has(attribute.id);
      })
      .sort(
        (left, right) =>
          (bindOrder.get(left.id) ?? 999) - (bindOrder.get(right.id) ?? 999) ||
          left.name.localeCompare(right.name),
      );
    const valuesByAttribute = new Map<string, Map<string, Set<string>>>();
    for (const row of values) {
      const value = row.value.trim();
      if (!value || /^\d{1,4}$/.test(value)) continue;
      const byValue =
        valuesByAttribute.get(row.attributeId) ??
        new Map<string, Set<string>>();
      const productIdsForValue = byValue.get(value) ?? new Set<string>();
      productIdsForValue.add(row.productId);
      byValue.set(value, productIdsForValue);
      valuesByAttribute.set(row.attributeId, byValue);
    }

    const result = relevant
      .map((attribute) => {
        const byValue = valuesByAttribute.get(attribute.id) ?? new Map();
        const sorted = [...byValue.keys()].sort((a, b) =>
          a.localeCompare(b, undefined, { numeric: true }),
        );
        const counts: Record<string, number> = {};
        for (const value of sorted) {
          counts[value] = byValue.get(value)?.size ?? 0;
        }
        return {
          id: attribute.id,
          name: attribute.name,
          slug: attribute.slug,
          type: attribute.type,
          unit: attribute.unit ?? '',
          values: sorted,
          counts,
        };
      })
      .filter((attribute) => attribute.values.length > 0);

    const knownNames = new Set(
      result.map((attribute) => attribute.name.toLowerCase()),
    );
    const extraByLabel = new Map<string, Map<string, Set<string>>>();
    for (const row of extras) {
      const label = row.label.trim();
      const value = row.value.trim();
      if (
        !label ||
        !value ||
        label.toLowerCase() === 'sku' ||
        /^\d{1,4}$/.test(value)
      )
        continue;
      if (knownNames.has(label.toLowerCase())) continue;
      const byValue = extraByLabel.get(label) ?? new Map<string, Set<string>>();
      const productIdsForValue = byValue.get(value) ?? new Set<string>();
      productIdsForValue.add(row.productId);
      byValue.set(value, productIdsForValue);
      extraByLabel.set(label, byValue);
    }

    const extraFilters = [...extraByLabel.entries()]
      .map(([label, byValue]) => {
        const sorted = [...byValue.keys()].sort((a, b) =>
          a.localeCompare(b, undefined, { numeric: true }),
        );
        const counts: Record<string, number> = {};
        for (const value of sorted) {
          counts[value] = byValue.get(value)?.size ?? 0;
        }
        return {
          id: `extra:${slugify(label)}`,
          name: label,
          slug: slugify(label),
          type: 'text',
          unit: '',
          values: sorted,
          counts,
        };
      })
      .filter((attribute) => attribute.values.length > 0)
      .sort((left, right) => left.name.localeCompare(right.name));

    return [...result, ...extraFilters];
  }

  async findPublicBySlug(
    slug: string,
    locale?: CatalogLocale,
  ): Promise<PublicProduct | null> {
    const [joined] = await this.db
      .select({
        row: products,
        brandName: brands.name,
        brandNameAm: brands.nameAm,
        brandNameOm: brands.nameOm,
        brandStatus: brands.status,
        categoryName: categories.name,
        categoryNameAm: categories.nameAm,
        categoryNameOm: categories.nameOm,
        categoryId: categories.id,
      })
      .from(products)
      .leftJoin(brands, eq(products.brandId, brands.id))
      .leftJoin(categories, eq(products.categoryId, categories.id))
      .where(and(this.publicVisible(), eq(products.slug, slug)))
      .limit(1);
    if (!joined) return null;
    const [item] = await this.hydratePublic([joined], locale);
    return item ?? null;
  }

  async listPublicRelated(
    slug: string,
    limit = 24,
    locale?: CatalogLocale,
  ): Promise<PublicProduct[] | null> {
    const product = await this.findPublicBySlug(slug);
    if (!product) return null;
    if (!product.category) return [];

    const [source] = await this.db
      .select({
        id: products.id,
        categoryId: products.categoryId,
        brandId: products.brandId,
        priceEtb: products.priceEtb,
        parentId: categories.parentId,
      })
      .from(products)
      .leftJoin(categories, eq(products.categoryId, categories.id))
      .where(eq(products.id, product.id))
      .limit(1);
    if (!source?.categoryId) return [];

    const familyIds = await this.relatedCategoryIds(
      source.categoryId,
      source.parentId,
    );
    if (!familyIds.length) return [];
    const joined = await this.db
      .select({
        row: products,
        brandName: brands.name,
        brandNameAm: brands.nameAm,
        brandNameOm: brands.nameOm,
        brandStatus: brands.status,
        categoryName: categories.name,
        categoryNameAm: categories.nameAm,
        categoryNameOm: categories.nameOm,
        categoryId: categories.id,
      })
      .from(products)
      .leftJoin(brands, eq(products.brandId, brands.id))
      .leftJoin(categories, eq(products.categoryId, categories.id))
      .where(
        and(
          this.publicVisible(),
          inArray(products.categoryId, familyIds),
          ne(products.id, product.id),
        ),
      )
      .limit(40);
    if (!joined.length) return [];

    const hydrated = await this.hydratePublic(joined, locale);
    const sourceSpecs = specMap(product.specs);
    const sourcePrice = Number(source.priceEtb);
    return hydrated
      .map((item) => ({
        item,
        score: relatedScore({
          sameCategory: item.category === product.category,
          sameBrand: Boolean(source.brandId) && item.brand === product.brand,
          sourceSpecs,
          candidateSpecs: specMap(item.specs),
          sourcePrice,
          candidatePrice: Number(item.priceEtb),
        }),
      }))
      .sort(
        (left, right) =>
          right.score - left.score ||
          left.item.name.localeCompare(right.item.name),
      )
      .slice(0, limit)
      .map((entry) => entry.item);
  }

  private async relatedCategoryIds(
    categoryId: string,
    parentId: string | null,
  ): Promise<string[]> {
    const rootId = parentId ?? categoryId;
    const rows = await this.db
      .select({ id: categories.id })
      .from(categories)
      .where(or(eq(categories.id, rootId), eq(categories.parentId, rootId)));
    const ids = rows.map((row) => row.id);
    return ids.length ? ids : [categoryId];
  }

  private publicVisible() {
    return and(
      eq(products.status, 'active'),
      or(isNull(products.brandId), eq(brands.status, 'active')),
      or(isNull(products.categoryId), eq(categories.status, 'active')),
    );
  }

  private publicWhere(query: PublicProductQuery) {
    const filters: SQL[] = [this.publicVisible()!];
    if (query.ids?.length) {
      filters.push(inArray(products.id, query.ids));
      return and(...filters);
    }
    if (query.q) {
      const like = `%${escapeLike(query.q)}%`;
      filters.push(
        or(
          sql`${products.searchVector} @@ plainto_tsquery('simple', ${query.q})`,
          sql`${products.sku} ilike ${like} escape '\\'`,
          sql`${brands.name} ilike ${like} escape '\\'`,
          sql`${categories.name} ilike ${like} escape '\\'`,
          sql`exists (
            select 1 from product_attribute_values pav
            where pav.product_id = ${products.id}
              and pav.value ilike ${like} escape '\\'
          )`,
          sql`exists (
            select 1 from product_extra_specs pes
            where pes.product_id = ${products.id}
              and (pes.label ilike ${like} escape '\\' or pes.value ilike ${like} escape '\\')
          )`,
          sql`exists (
            select 1 from product_accessories pa
            where pa.product_id = ${products.id}
              and pa.label ilike ${like} escape '\\'
          )`,
          sql`exists (
            select 1 from product_tags pt
            where pt.product_id = ${products.id}
              and pt.tag ilike ${like} escape '\\'
          )`,
        )!,
      );
    }
    if (query.category) {
      filters.push(
        or(
          eq(categories.name, query.category),
          eq(categories.slug, query.category),
          sql`exists (
            select 1 from categories parent
            where parent.id = ${categories.parentId}
              and (parent.name = ${query.category} or parent.slug = ${query.category})
          )`,
        )!,
      );
    }
    for (const attribute of query.attributes ?? []) {
      const values = attribute.values;
      if (!values.length) continue;
      filters.push(publicAttributeFilterSql(products.id, attribute));
    }
    if (query.brands?.length) {
      filters.push(
        or(
          ...query.brands.flatMap((brand) => [
            eq(brands.name, brand),
            eq(brands.slug, brand),
          ]),
        )!,
      );
    }
    if (query.minPrice) filters.push(gte(products.priceEtb, query.minPrice));
    if (query.maxPrice) filters.push(lte(products.priceEtb, query.maxPrice));
    if (query.featured !== undefined) {
      filters.push(eq(products.featured, query.featured));
    }
    if (query.onSale) {
      filters.push(sql`${products.compareEtb} > ${products.priceEtb}`);
    }
    if (query.condition) {
      filters.push(eq(products.condition, query.condition));
    }
    if (query.requireAvailableStock) {
      filters.push(sql`${availableQtySql()} >= 1`);
    } else if (query.inStock) {
      filters.push(sql`${availableQtySql()} > 0 or ${products.allowBackorder}`);
    }
    return and(...filters);
  }

  private publicOrder(query: PublicProductQuery) {
    if (query.sort === 'price_asc')
      return [asc(products.priceEtb), products.name];
    if (query.sort === 'price_desc')
      return [desc(products.priceEtb), products.name];
    if (query.sort === 'newest')
      return [
        desc(products.publishedAt),
        desc(products.createdAt),
        products.name,
      ];
    if (query.sort === 'top_rated')
      return [
        desc(sql`coalesce(${productRatingStats.ratingAvg}, '0')`),
        desc(sql`coalesce(${productRatingStats.ratingCount}, 0)`),
        products.name,
      ];
    if (query.sort === 'newest_deal') return newestDealOrder();
    if (query.sort === 'popular' || query.sort === 'recommended')
      return [
        desc(popularScoreSql()),
        desc(sql`coalesce(${productSalesStats.soldQty}, 0)`),
        desc(sql`coalesce(${productRatingStats.ratingAvg}, '0')`),
        products.name,
      ];
    if (query.q) {
      return [
        desc(
          sql`ts_rank(${products.searchVector}, plainto_tsquery('simple', ${query.q}))`,
        ),
        desc(products.featured),
        products.name,
      ];
    }
    return [
      desc(popularScoreSql()),
      desc(sql`coalesce(${productSalesStats.soldQty}, 0)`),
      products.name,
    ];
  }

  async listCategoryPopularity(): Promise<
    Map<string, { rating: number; sold: number; score: number }>
  > {
    const rows = await this.db
      .select({
        categoryId: products.categoryId,
        parentId: categories.parentId,
        ratingAvg: productRatingStats.ratingAvg,
        soldQty: productSalesStats.soldQty,
      })
      .from(products)
      .leftJoin(categories, eq(products.categoryId, categories.id))
      .leftJoin(
        productRatingStats,
        eq(productRatingStats.productId, products.id),
      )
      .leftJoin(productSalesStats, eq(productSalesStats.productId, products.id))
      .where(eq(products.status, 'active'));

    const buckets = new Map<
      string,
      { ratingTotal: number; ratingCount: number; sold: number }
    >();
    for (const row of rows) {
      if (!row.categoryId) continue;
      const rootId = row.parentId ?? row.categoryId;
      const current = buckets.get(rootId) ?? {
        ratingTotal: 0,
        ratingCount: 0,
        sold: 0,
      };
      current.ratingTotal += Number(row.ratingAvg ?? 0);
      current.ratingCount += 1;
      current.sold += row.soldQty ?? 0;
      buckets.set(rootId, current);
      if (row.parentId) {
        const child = buckets.get(row.categoryId) ?? {
          ratingTotal: 0,
          ratingCount: 0,
          sold: 0,
        };
        child.ratingTotal += Number(row.ratingAvg ?? 0);
        child.ratingCount += 1;
        child.sold += row.soldQty ?? 0;
        buckets.set(row.categoryId, child);
      }
    }

    return new Map(
      [...buckets.entries()].map(([id, bucket]) => {
        const rating = bucket.ratingCount
          ? bucket.ratingTotal / bucket.ratingCount
          : 0;
        return [
          id,
          {
            rating,
            sold: bucket.sold,
            score: rating * 12 + Math.log(1 + bucket.sold) * 6,
          },
        ];
      }),
    );
  }

  private async hydratePublic(
    joined: PublicProductJoin[],
    locale?: CatalogLocale,
  ): Promise<PublicProduct[]> {
    const catalogLocale = parseCatalogLocale(locale);
    if (joined.length === 0) return [];
    const ids = joined.map((entry) => entry.row.id);
    const categoryIds = [
      ...new Set(
        joined
          .map((entry) => entry.row.categoryId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];

    const [
      images,
      values,
      extras,
      accessories,
      variants,
      ratings,
      sales,
      views,
      binds,
    ] = await Promise.all([
      this.db
        .select()
        .from(productImages)
        .where(inArray(productImages.productId, ids))
        .orderBy(asc(productImages.sortOrder)),
      this.db
        .select({
          productId: productAttributeValues.productId,
          attributeId: productAttributeValues.attributeId,
          value: productAttributeValues.value,
          name: attributes.name,
          unit: attributes.unit,
        })
        .from(productAttributeValues)
        .innerJoin(
          attributes,
          eq(productAttributeValues.attributeId, attributes.id),
        )
        .where(inArray(productAttributeValues.productId, ids)),
      this.db
        .select()
        .from(productExtraSpecs)
        .where(inArray(productExtraSpecs.productId, ids))
        .orderBy(asc(productExtraSpecs.sortOrder)),
      this.db
        .select()
        .from(productAccessories)
        .where(inArray(productAccessories.productId, ids))
        .orderBy(asc(productAccessories.sortOrder)),
      this.db
        .select()
        .from(productVariants)
        .where(inArray(productVariants.productId, ids)),
      this.db
        .select()
        .from(productRatingStats)
        .where(inArray(productRatingStats.productId, ids)),
      this.db
        .select()
        .from(productSalesStats)
        .where(inArray(productSalesStats.productId, ids)),
      this.db
        .select()
        .from(productViewStats)
        .where(inArray(productViewStats.productId, ids)),
      categoryIds.length
        ? this.db
            .select()
            .from(categoryAttributes)
            .where(inArray(categoryAttributes.categoryId, categoryIds))
        : Promise.resolve([]),
    ]);

    return joined.map((entry) => {
      const row = entry.row;
      const gallery = images
        .filter((image) => image.productId === row.id)
        .map((image) => image.url);
      const productVariantsRows = variants.filter(
        (variant) => variant.productId === row.id && variant.isActive,
      );
      const hasActiveVariants = productVariantsRows.length > 0;
      const available = hasActiveVariants
        ? productVariantsRows.reduce(
            (sum, variant) =>
              sum + Math.max(0, variant.stockQty - variant.reservedQty),
            0,
          )
        : Math.max(0, row.stockQty - row.reservedQty);
      const sellable = available > 0 || row.allowBackorder;
      const rating = ratings.find((item) => item.productId === row.id);
      const sold = sales.find((item) => item.productId === row.id);
      const viewers =
        views.find((item) => item.productId === row.id)?.viewers ?? 0;
      const bindOrder = new Map(
        binds
          .filter((bind) => bind.categoryId === row.categoryId)
          .map((bind) => [bind.attributeId, bind.sortOrder]),
      );
      const attributeSpecs = values
        .filter((value) => value.productId === row.id)
        .sort(
          (left, right) =>
            (bindOrder.get(left.attributeId) ?? 999) -
            (bindOrder.get(right.attributeId) ?? 999),
        )
        .map((value) => ({
          label: value.name,
          value: value.unit ? `${value.value} ${value.unit}` : value.value,
        }));
      const extraSpecs = extras
        .filter((spec) => spec.productId === row.id)
        .map((spec) => ({ label: spec.label, value: spec.value }));

      return {
        id: row.id,
        slug: row.slug,
        name: row.name,
        brand: localizedName(
          catalogLocale,
          entry.brandName ?? '',
          entry.brandNameAm,
          entry.brandNameOm,
        ),
        category: localizedName(
          catalogLocale,
          entry.categoryName ?? '',
          entry.categoryNameAm,
          entry.categoryNameOm,
        ),
        priceEtb: row.priceEtb,
        originalPriceEtb:
          compareMoney(row.compareEtb, row.priceEtb) > 0
            ? row.compareEtb
            : row.priceEtb,
        stockQty: available,
        isInStock: sellable,
        warrantyMonths: row.warrantyMonths,
        condition: row.condition,
        badge: row.badge,
        description: row.description ?? '',
        shortDescription: row.shortDescription ?? '',
        image: gallery[0] ?? '',
        gallery,
        specs: [
          ...attributeSpecs,
          ...extraSpecs,
          { label: 'SKU', value: row.sku },
        ],
        includedAccessories: accessories
          .filter((item) => item.productId === row.id)
          .map((item) => item.label),
        sku: row.sku,
        rating: Number(rating?.ratingAvg ?? 0),
        reviewCount: rating?.ratingCount ?? 0,
        soldCount: sold?.soldQty ?? 0,
        viewers:
          row.showViewers && viewers >= MIN_VIEWERS_SHOWN ? viewers : null,
        featured: row.featured,
        variants: productVariantsRows.map((variant) => ({
          id: variant.id,
          name: variant.name,
          sku: variant.sku,
          extraEtb: variant.extraEtb,
          stockQty: Math.max(0, variant.stockQty - variant.reservedQty),
          active: variant.isActive,
        })),
      };
    });
  }

  private async hydrate(rows: ProductRow[]): Promise<ProductAdmin[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.id);

    const [images, values, extras, accessories, tags, variants] =
      await Promise.all([
        this.db
          .select()
          .from(productImages)
          .where(inArray(productImages.productId, ids))
          .orderBy(asc(productImages.sortOrder)),
        this.db
          .select()
          .from(productAttributeValues)
          .where(inArray(productAttributeValues.productId, ids)),
        this.db
          .select()
          .from(productExtraSpecs)
          .where(inArray(productExtraSpecs.productId, ids))
          .orderBy(asc(productExtraSpecs.sortOrder)),
        this.db
          .select()
          .from(productAccessories)
          .where(inArray(productAccessories.productId, ids))
          .orderBy(asc(productAccessories.sortOrder)),
        this.db
          .select()
          .from(productTags)
          .where(inArray(productTags.productId, ids)),
        this.db
          .select()
          .from(productVariants)
          .where(inArray(productVariants.productId, ids))
          .orderBy(asc(productVariants.sortOrder)),
      ]);

    return rows.map((row) => {
      const productImagesRows = images.filter(
        (image) => image.productId === row.id,
      );
      const imageFiles = productImagesRows.map((image) => ({
        mediaId: image.mediaId,
        url: image.url,
        alt: image.alt ?? '',
      }));
      const valuesMap: Record<string, string> = {};
      for (const value of values) {
        if (value.productId === row.id)
          valuesMap[value.attributeId] = value.value;
      }
      return {
        id: row.id,
        name: row.name,
        slug: row.slug,
        sku: row.sku,
        barcode: row.barcode ?? '',
        brandId: row.brandId,
        categoryId: row.categoryId,
        status: row.status,
        condition: row.condition,
        featured: row.featured,
        badge: row.badge ?? '',
        shortDescription: row.shortDescription ?? '',
        description: row.description ?? '',
        priceEtb: row.priceEtb,
        compareEtb: row.compareEtb,
        costEtb: row.costEtb,
        stockQty: row.stockQty,
        reservedQty: row.reservedQty,
        lowStockAt: row.lowStockAt,
        allowBackorder: row.allowBackorder,
        prepayOnly: row.prepayOnly,
        showViewers: row.showViewers,
        refundable: row.refundable,
        warrantyMonths: row.warrantyMonths,
        weightKg: row.weightKg,
        lengthCm: row.lengthCm,
        widthCm: row.widthCm,
        heightCm: row.heightCm,
        images: imageFiles.map((image) => image.url),
        imageFiles,
        values: valuesMap,
        extraSpecs: extras
          .filter((spec) => spec.productId === row.id)
          .map((spec) => ({
            id: spec.id,
            label: spec.label,
            value: spec.value,
          })),
        accessories: accessories
          .filter((item) => item.productId === row.id)
          .map((item) => item.label),
        tags: tags
          .filter((item) => item.productId === row.id)
          .map((item) => item.tag),
        variants: variants
          .filter((variant) => variant.productId === row.id)
          .map((variant) => ({
            id: variant.id,
            name: variant.name,
            sku: variant.sku,
            extraEtb: variant.extraEtb,
            stockQty: variant.stockQty,
            reservedQty: variant.reservedQty,
            active: variant.isActive,
          })),
        updatedAt: row.updatedAt.toISOString(),
      };
    });
  }
}

function escapeLike(value: string) {
  return value.replace(/[\\%_]/g, '\\$&');
}

function hasActiveVariantsSql() {
  return sql`exists (
    select 1 from product_variants v
    where v.product_id = ${products.id} and v.is_active = true
  )`;
}

export function availableQtySql() {
  return sql`(
    case
      when ${hasActiveVariantsSql()} then coalesce((
        select sum(greatest(v.stock_qty - v.reserved_qty, 0))
        from product_variants v
        where v.product_id = ${products.id} and v.is_active = true
      ), 0)
      else greatest(${products.stockQty} - ${products.reservedQty}, 0)
    end
  )`;
}

function specMap(specs: { label: string; value: string }[]) {
  const map = new Map<string, string>();
  for (const spec of specs) {
    const label = spec.label.trim().toLowerCase();
    const value = spec.value.trim().toLowerCase();
    if (!label || !value) continue;
    map.set(label, value);
  }
  return map;
}

function specTokens(value: string) {
  return value
    .split(/[^a-z0-9+]+/)
    .map((token) => token.trim())
    .filter((token) => token.length >= 2);
}

function relatedScore(input: {
  sameCategory: boolean;
  sameBrand: boolean;
  sourceSpecs: Map<string, string>;
  candidateSpecs: Map<string, string>;
  sourcePrice: number;
  candidatePrice: number;
}) {
  let score = input.sameCategory ? 40 : 12;
  if (input.sameBrand) score += 24;
  const sourceTokens = new Set<string>();
  for (const [label, value] of input.sourceSpecs) {
    if (label === 'sku' || label === 'brand' || label === 'category') continue;
    for (const token of specTokens(`${label} ${value}`))
      sourceTokens.add(token);
    const candidateValue = input.candidateSpecs.get(label);
    if (!candidateValue) continue;
    if (candidateValue === value) {
      score += 16;
      continue;
    }
    const shared = specTokens(candidateValue).filter((token) =>
      specTokens(value).includes(token),
    ).length;
    score += shared ? 8 + shared * 4 : 4;
  }
  for (const [label, value] of input.candidateSpecs) {
    if (label === 'sku' || label === 'brand' || label === 'category') continue;
    if (input.sourceSpecs.has(label)) continue;
    for (const token of specTokens(`${label} ${value}`)) {
      if (sourceTokens.has(token)) score += 6;
    }
  }
  if (input.sourcePrice > 0 && input.candidatePrice > 0) {
    const gap =
      Math.abs(input.sourcePrice - input.candidatePrice) / input.sourcePrice;
    score += Math.max(0, Math.round(18 - gap * 16));
  }
  return score;
}
