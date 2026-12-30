import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, sql } from 'drizzle-orm';
import { sqlRows } from '../../common/http/sql-rows.js';
import type { Database, Transaction } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import {
  auditLogs,
  orderItems,
  outboxEvents,
  productVariants,
  products,
  stockMovements,
  stockReservations,
} from '../../database/schema/index.js';

export type StockReason =
  | 'Received'
  | 'Returned'
  | 'Damaged'
  | 'Count correction'
  | 'Product edit'
  | 'Order'
  | 'Order cancelled';

export type LockedStock = {
  productId: string;
  variantId: string | null;
  name: string;
  sku: string;
  stockQty: number;
  reservedQty: number;
  lowStockAt: number;
  hasVariants: boolean;
};

@Injectable()
export class InventoryRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  listMovements(limit = 200) {
    return this.db
      .select()
      .from(stockMovements)
      .orderBy(desc(stockMovements.createdAt))
      .limit(limit);
  }

  async lockProduct(
    tx: Transaction,
    productId: string,
    variantId: string | null,
  ): Promise<LockedStock | null> {
    await tx.execute(
      sql`select id from products where id = ${productId} for update`,
    );
    const [product] = await tx
      .select()
      .from(products)
      .where(eq(products.id, productId))
      .limit(1);
    if (!product) return null;

    const variants = await tx
      .select({ id: productVariants.id })
      .from(productVariants)
      .where(eq(productVariants.productId, productId));
    const hasVariants = variants.length > 0;

    if (variantId) {
      await tx.execute(
        sql`select id from product_variants where id = ${variantId} for update`,
      );
      const [variant] = await tx
        .select()
        .from(productVariants)
        .where(eq(productVariants.id, variantId))
        .limit(1);
      if (!variant || variant.productId !== productId) return null;
      return {
        productId,
        variantId,
        name: `${product.name}, ${variant.name}`,
        sku: variant.sku,
        stockQty: variant.stockQty,
        reservedQty: variant.reservedQty,
        lowStockAt: product.lowStockAt,
        hasVariants,
      };
    }

    return {
      productId,
      variantId: null,
      name: product.name,
      sku: product.sku,
      stockQty: product.stockQty,
      reservedQty: product.reservedQty,
      lowStockAt: product.lowStockAt,
      hasVariants,
    };
  }

  async setQuantity(
    tx: Transaction,
    locked: LockedStock,
    quantity: number,
    reason: StockReason,
    note: string | null,
    staffUserId: string,
    ip: string | null,
    receiptId: string | null = null,
  ): Promise<LockedStock> {
    const delta = quantity - locked.stockQty;
    if (locked.variantId) {
      await tx
        .update(productVariants)
        .set({ stockQty: quantity, updatedAt: new Date() })
        .where(eq(productVariants.id, locked.variantId));
    } else {
      await tx
        .update(products)
        .set({ stockQty: quantity, updatedAt: new Date() })
        .where(eq(products.id, locked.productId));
    }

    if (delta !== 0) {
      await tx.insert(stockMovements).values({
        productId: locked.productId,
        variantId: locked.variantId,
        productName: locked.name,
        sku: locked.sku,
        delta,
        quantityAfter: quantity,
        reason,
        note,
        receiptId,
        staffUserId,
      });
    }

    await tx.insert(auditLogs).values({
      staffUserId,
      action: 'inventory.adjust',
      entity: 'product',
      entityId: locked.productId,
      before: { stockQty: locked.stockQty, variantId: locked.variantId },
      after: { stockQty: quantity, variantId: locked.variantId, reason, note },
      ip,
    });
    await tx.insert(outboxEvents).values({
      topic: 'catalog.changed',
      payload: {
        entity: 'product',
        id: locked.productId,
        action: 'updated',
      },
    });

    return { ...locked, stockQty: quantity };
  }

  /**
   * Conditional hold: available = on-hand minus reserved. Empty RETURNING
   * means the units are gone. Backorder skips the available check.
   */
  async reserve(
    tx: Transaction,
    input: {
      productId: string;
      variantId: string | null;
      quantity: number;
      allowBackorder: boolean;
    },
  ): Promise<{
    reservedQty: number;
    stockQty: number;
    availableQty: number;
  } | null> {
    if (input.variantId) {
      const result = await tx.execute<{
        reserved_qty: number;
        stock_qty: number;
      }>(
        input.allowBackorder
          ? sql`
              UPDATE product_variants
              SET reserved_qty = reserved_qty + ${input.quantity},
                  updated_at = now()
              WHERE id = ${input.variantId}
                AND product_id = ${input.productId}
                AND is_active = true
              RETURNING reserved_qty, stock_qty
            `
          : sql`
              UPDATE product_variants
              SET reserved_qty = reserved_qty + ${input.quantity},
                  updated_at = now()
              WHERE id = ${input.variantId}
                AND product_id = ${input.productId}
                AND is_active = true
                AND stock_qty - reserved_qty >= ${input.quantity}
              RETURNING reserved_qty, stock_qty
            `,
      );
      const row = sqlRows<{ reserved_qty: number; stock_qty: number }>(
        result,
      )[0];
      if (!row) return null;
      return {
        reservedQty: Number(row.reserved_qty),
        stockQty: Number(row.stock_qty),
        availableQty: Math.max(
          0,
          Number(row.stock_qty) - Number(row.reserved_qty),
        ),
      };
    }

    const result = await tx.execute<{
      reserved_qty: number;
      stock_qty: number;
    }>(
      input.allowBackorder
        ? sql`
            UPDATE products
            SET reserved_qty = reserved_qty + ${input.quantity},
                updated_at = now()
            WHERE id = ${input.productId}
              AND status = 'active'
            RETURNING reserved_qty, stock_qty
          `
        : sql`
            UPDATE products
            SET reserved_qty = reserved_qty + ${input.quantity},
                updated_at = now()
            WHERE id = ${input.productId}
              AND status = 'active'
              AND stock_qty - reserved_qty >= ${input.quantity}
            RETURNING reserved_qty, stock_qty
          `,
    );
    const row = sqlRows<{ reserved_qty: number; stock_qty: number }>(result)[0];
    if (!row) return null;
    return {
      reservedQty: Number(row.reserved_qty),
      stockQty: Number(row.stock_qty),
      availableQty: Math.max(
        0,
        Number(row.stock_qty) - Number(row.reserved_qty),
      ),
    };
  }

  async consumeReservation(
    tx: Transaction,
    reservation: {
      id: string;
      productId: string;
      variantId: string | null;
      quantity: number;
    },
    orderNumber: string,
    orderId: string,
  ): Promise<LockedStock | null> {
    const locked = await this.lockProduct(
      tx,
      reservation.productId,
      reservation.variantId,
    );
    if (!locked) return null;
    if (locked.stockQty < reservation.quantity) return null;
    if (locked.reservedQty < reservation.quantity) return null;

    const nextStock = locked.stockQty - reservation.quantity;
    const nextReserved = locked.reservedQty - reservation.quantity;
    if (reservation.variantId) {
      await tx
        .update(productVariants)
        .set({
          stockQty: nextStock,
          reservedQty: nextReserved,
          updatedAt: new Date(),
        })
        .where(eq(productVariants.id, reservation.variantId));
    } else {
      await tx
        .update(products)
        .set({
          stockQty: nextStock,
          reservedQty: nextReserved,
          updatedAt: new Date(),
        })
        .where(eq(products.id, reservation.productId));
    }

    await tx.insert(stockMovements).values({
      productId: reservation.productId,
      variantId: reservation.variantId,
      productName: locked.name,
      sku: locked.sku,
      delta: -reservation.quantity,
      quantityAfter: nextStock,
      reason: 'Order',
      note: orderNumber,
      orderId,
    });
    await tx
      .update(stockReservations)
      .set({ status: 'consumed', updatedAt: new Date() })
      .where(
        and(
          eq(stockReservations.id, reservation.id),
          eq(stockReservations.status, 'held'),
        ),
      );
    return { ...locked, stockQty: nextStock, reservedQty: nextReserved };
  }

  async releaseReservation(
    tx: Transaction,
    reservation: {
      id: string;
      productId: string;
      variantId: string | null;
      quantity: number;
    },
  ): Promise<LockedStock | null> {
    const locked = await this.lockProduct(
      tx,
      reservation.productId,
      reservation.variantId,
    );
    if (!locked) return null;
    const nextReserved = Math.max(0, locked.reservedQty - reservation.quantity);
    if (reservation.variantId) {
      await tx
        .update(productVariants)
        .set({ reservedQty: nextReserved, updatedAt: new Date() })
        .where(eq(productVariants.id, reservation.variantId));
    } else {
      await tx
        .update(products)
        .set({ reservedQty: nextReserved, updatedAt: new Date() })
        .where(eq(products.id, reservation.productId));
    }
    await tx
      .update(stockReservations)
      .set({ status: 'released', updatedAt: new Date() })
      .where(
        and(
          eq(stockReservations.id, reservation.id),
          eq(stockReservations.status, 'held'),
        ),
      );
    return { ...locked, reservedQty: nextReserved };
  }

  heldForOrder(tx: Transaction, orderId: string) {
    return tx
      .select()
      .from(stockReservations)
      .where(
        and(
          eq(stockReservations.orderId, orderId),
          eq(stockReservations.status, 'held'),
        ),
      )
      .orderBy(stockReservations.productId, stockReservations.variantId);
  }

  async markStockTaken(tx: Transaction, orderItemId: string, quantity: number) {
    await tx
      .update(orderItems)
      .set({ stockTaken: quantity })
      .where(eq(orderItems.id, orderItemId));
  }

  /** The earliest deadline among the units still held. Null when there is none. */
  async holdDeadline(tx: Transaction, orderId: string): Promise<Date | null> {
    const held = await this.heldForOrder(tx, orderId);
    const times = held.flatMap((row) =>
      row.expiresAt ? [row.expiresAt.getTime()] : [],
    );
    return times.length > 0 ? new Date(Math.min(...times)) : null;
  }

  /** Moves every hold of the order to a new deadline. Null means no deadline. */
  async setHoldDeadline(
    tx: Transaction,
    orderId: string,
    expiresAt: Date | null,
  ) {
    await tx
      .update(stockReservations)
      .set({ expiresAt, updatedAt: new Date() })
      .where(
        and(
          eq(stockReservations.orderId, orderId),
          eq(stockReservations.status, 'held'),
        ),
      );
  }

  async returnStock(
    tx: Transaction,
    input: {
      productId: string;
      variantId: string | null;
      quantity: number;
    },
    orderNumber: string,
    orderId: string,
    staffUserId: string | null,
    reason: 'Order cancelled' | 'Returned' = 'Order cancelled',
  ): Promise<LockedStock | null> {
    if (input.quantity <= 0) return null;
    const locked = await this.lockProduct(tx, input.productId, input.variantId);
    if (!locked) return null;
    const nextStock = locked.stockQty + input.quantity;
    if (input.variantId) {
      await tx
        .update(productVariants)
        .set({ stockQty: nextStock, updatedAt: new Date() })
        .where(eq(productVariants.id, input.variantId));
    } else {
      await tx
        .update(products)
        .set({ stockQty: nextStock, updatedAt: new Date() })
        .where(eq(products.id, input.productId));
    }
    await tx.insert(stockMovements).values({
      productId: input.productId,
      variantId: input.variantId,
      productName: locked.name,
      sku: locked.sku,
      delta: input.quantity,
      quantityAfter: nextStock,
      reason,
      note: orderNumber,
      orderId,
      staffUserId,
    });
    return { ...locked, stockQty: nextStock };
  }

  async availableQty(
    tx: Transaction,
    productId: string,
    variantId: string | null,
  ): Promise<number> {
    const locked = await this.lockProduct(tx, productId, variantId);
    if (!locked) return 0;
    return Math.max(0, locked.stockQty - locked.reservedQty);
  }

  transaction<T>(fn: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.db.transaction(fn);
  }
}
