import { Inject, Injectable } from '@nestjs/common';
import { and, count, desc, eq, inArray, notInArray, sql } from 'drizzle-orm';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import {
  orders,
  products,
  productVariants,
  staffUsers,
  stockMovements,
  stockReceipts,
} from '../../database/schema/index.js';
import type { ProductHistoryQuery } from './dto/product-history.query.js';
import type { StockReason } from './inventory.repository.js';

const ADDED: StockReason[] = ['Received', 'Returned'];
const SOLD: StockReason[] = ['Order', 'Order cancelled'];

@Injectable()
export class ProductHistoryRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  /** On-hand and held units, summed over the variants when there are any. */
  async findProduct(productId: string) {
    const [row] = await this.db
      .select({
        id: products.id,
        name: products.name,
        sku: products.sku,
        createdAt: products.createdAt,
        stockQty: sql<number>`coalesce(sum(${productVariants.stockQty}), ${products.stockQty})::int`,
        reservedQty: sql<number>`coalesce(sum(${productVariants.reservedQty}), ${products.reservedQty})::int`,
      })
      .from(products)
      .leftJoin(productVariants, eq(productVariants.productId, products.id))
      .where(eq(products.id, productId))
      .groupBy(products.id);
    return row ?? null;
  }

  totals(productId: string) {
    return this.db
      .select({
        reason: stockMovements.reason,
        units: sql<number>`sum(${stockMovements.delta})::int`,
        rows: count(),
      })
      .from(stockMovements)
      .where(eq(stockMovements.productId, productId))
      .groupBy(stockMovements.reason);
  }

  list(productId: string, query: ProductHistoryQuery, pageSize: number) {
    return this.db
      .select({
        id: stockMovements.id,
        name: stockMovements.productName,
        sku: stockMovements.sku,
        delta: stockMovements.delta,
        quantityAfter: stockMovements.quantityAfter,
        reason: stockMovements.reason,
        note: stockMovements.note,
        createdAt: stockMovements.createdAt,
        staffName: staffUsers.fullName,
        orderNumber: orders.orderNumber,
        customerName: orders.customerName,
        receiptNumber: stockReceipts.receiptNumber,
      })
      .from(stockMovements)
      .leftJoin(staffUsers, eq(staffUsers.id, stockMovements.staffUserId))
      .leftJoin(orders, eq(orders.id, stockMovements.orderId))
      .leftJoin(stockReceipts, eq(stockReceipts.id, stockMovements.receiptId))
      .where(
        and(
          eq(stockMovements.productId, productId),
          query.type === 'added'
            ? inArray(stockMovements.reason, ADDED)
            : query.type === 'sold'
              ? inArray(stockMovements.reason, SOLD)
              : query.type === 'other'
                ? notInArray(stockMovements.reason, [...ADDED, ...SOLD])
                : undefined,
        ),
      )
      .orderBy(desc(stockMovements.createdAt), desc(stockMovements.id))
      .limit(pageSize)
      .offset((query.page - 1) * pageSize);
  }
}
