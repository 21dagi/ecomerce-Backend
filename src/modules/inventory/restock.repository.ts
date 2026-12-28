import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  asc,
  count,
  desc,
  eq,
  ilike,
  inArray,
  isNull,
  ne,
  or,
  sql,
} from 'drizzle-orm';
import type { Database, Transaction } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import {
  brands,
  categories,
  products,
  productVariants,
  staffUsers,
  stockReceipts,
} from '../../database/schema/index.js';
import { NO_BRAND, type RestockProductsQuery } from './dto/restock.query.js';

/** One more than the screen shows, to know whether the list was cut. */
export const RESTOCK_ROWS = 300;

@Injectable()
export class RestockRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  /** A top-level category stands for its subcategories too. */
  private inCategory(categoryId: string) {
    return and(
      ne(products.status, 'archived'),
      inArray(
        products.categoryId,
        this.db
          .select({ id: categories.id })
          .from(categories)
          .where(
            or(
              eq(categories.id, categoryId),
              eq(categories.parentId, categoryId),
            ),
          ),
      ),
    );
  }

  /** Only brands that have products in the category. */
  brandsIn(categoryId: string) {
    return this.db
      .select({
        id: brands.id,
        name: brands.name,
        productCount: count(products.id),
      })
      .from(products)
      .leftJoin(brands, eq(brands.id, products.brandId))
      .where(this.inCategory(categoryId))
      .groupBy(brands.id, brands.name)
      .orderBy(sql`${brands.name} asc nulls last`);
  }

  /** One row per sellable unit: the product, or each of its active variants. */
  productsIn(query: RestockProductsQuery) {
    const brandIds = query.brands.filter((id) => id !== NO_BRAND);
    const byBrand = [
      ...(brandIds.length ? [inArray(products.brandId, brandIds)] : []),
      ...(query.brands.includes(NO_BRAND) ? [isNull(products.brandId)] : []),
    ];
    const text = query.q
      ? `%${query.q.replace(/[\\%_]/g, (char) => `\\${char}`)}%`
      : null;
    return this.db
      .select({
        productId: products.id,
        variantId: productVariants.id,
        name: products.name,
        variantName: productVariants.name,
        sku: sql<string>`coalesce(${productVariants.sku}, ${products.sku})`,
        brand: brands.name,
        status: products.status,
        stockQty: sql<number>`coalesce(${productVariants.stockQty}, ${products.stockQty})`,
        reservedQty: sql<number>`coalesce(${productVariants.reservedQty}, ${products.reservedQty})`,
        lowStockAt: products.lowStockAt,
        image: sql<string | null>`(
          select pi.url from product_images pi
          where pi.product_id = ${products.id}
          order by pi.sort_order limit 1
        )`,
      })
      .from(products)
      .leftJoin(brands, eq(brands.id, products.brandId))
      .leftJoin(productVariants, eq(productVariants.productId, products.id))
      .where(
        and(
          this.inCategory(query.categoryId),
          byBrand.length ? or(...byBrand) : undefined,
          // No variants at all, or an active one.
          or(isNull(productVariants.id), eq(productVariants.isActive, true)),
          text
            ? or(
                ilike(products.name, text),
                ilike(products.sku, text),
                ilike(productVariants.sku, text),
              )
            : undefined,
        ),
      )
      .orderBy(
        asc(products.name),
        asc(products.id),
        asc(productVariants.sortOrder),
        asc(productVariants.id),
      )
      .limit(RESTOCK_ROWS + 1);
  }

  /** Null when this request was already saved. */
  async insertReceipt(
    tx: Transaction,
    values: typeof stockReceipts.$inferInsert,
  ) {
    const [row] = await tx
      .insert(stockReceipts)
      .values(values)
      .onConflictDoNothing({ target: stockReceipts.requestId })
      .returning();
    return row ?? null;
  }

  async findByRequest(tx: Transaction, requestId: string) {
    const [row] = await tx
      .select()
      .from(stockReceipts)
      .where(eq(stockReceipts.requestId, requestId))
      .limit(1);
    return row ?? null;
  }

  listReceipts(limit = 20) {
    return this.db
      .select({
        id: stockReceipts.id,
        receiptNumber: stockReceipts.receiptNumber,
        note: stockReceipts.note,
        lineCount: stockReceipts.lineCount,
        unitCount: stockReceipts.unitCount,
        createdAt: stockReceipts.createdAt,
        staffName: staffUsers.fullName,
      })
      .from(stockReceipts)
      .innerJoin(staffUsers, eq(staffUsers.id, stockReceipts.staffUserId))
      .orderBy(desc(stockReceipts.receiptNumber))
      .limit(limit);
  }
}
