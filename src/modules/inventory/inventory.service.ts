import { HttpStatus, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import type { Transaction } from '../../database/database.client.js';
import {
  CATALOG_CHANGED,
  type CatalogChangedEvent,
} from '../catalog/catalog.events.js';
import type { AdjustStockBody } from './dto/adjust-stock.body.js';
import {
  STOCK_CHANGED,
  STOCK_LOW,
  type StockChangedEvent,
} from './inventory.events.js';
import {
  InventoryRepository,
  type LockedStock,
  type StockReason,
} from './inventory.repository.js';

export type StockWriteMeta = {
  staffUserId: string;
  ip: string | null;
};

@Injectable()
export class InventoryService {
  constructor(
    private readonly inventory: InventoryRepository,
    private readonly events: EventEmitter2,
  ) {}

  async listMovements() {
    const rows = await this.inventory.listMovements();
    return {
      items: rows.map((row) => ({
        id: row.id,
        productId: row.productId,
        variantId: row.variantId,
        name: row.productName,
        sku: row.sku,
        delta: row.delta,
        after: row.quantityAfter,
        reason: row.reason,
        note: row.note ?? '',
        at: row.createdAt.toISOString(),
      })),
    };
  }

  async adjust(body: AdjustStockBody, meta: StockWriteMeta) {
    const result = await this.inventory.transaction((tx) =>
      this.apply(tx, {
        productId: body.productId,
        variantId: body.variantId ?? null,
        quantity: body.quantity,
        reason: body.reason,
        note: body.note?.trim() || null,
        meta,
      }),
    );
    this.emit(result);
    return {
      productId: result.productId,
      variantId: result.variantId,
      quantity: result.stockQty,
    };
  }

  /** Used by product create/edit so stock writes stay in the inventory module. */
  async apply(
    tx: Transaction,
    input: {
      productId: string;
      variantId: string | null;
      quantity: number;
      reason: StockReason;
      note: string | null;
      meta: StockWriteMeta;
    },
  ): Promise<LockedStock> {
    const locked = await this.inventory.lockProduct(
      tx,
      input.productId,
      input.variantId,
    );
    if (!locked) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'That product was not found.',
      );
    }
    if (!input.variantId && locked.hasVariants && input.quantity !== 0) {
      throw new AppError(
        ErrorCode.CONFLICT,
        HttpStatus.CONFLICT,
        'This product is sold by variant. Adjust stock on the variant.',
      );
    }
    if (input.variantId && !locked.hasVariants) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'That variant was not found.',
      );
    }
    if (input.quantity < locked.reservedQty) {
      throw new AppError(
        ErrorCode.STOCK_UNAVAILABLE,
        HttpStatus.CONFLICT,
        `Only ${locked.stockQty - locked.reservedQty} units are free. ${locked.reservedQty} are reserved.`,
      );
    }
    if (input.quantity === locked.stockQty) return locked;
    return this.inventory.setQuantity(
      tx,
      locked,
      input.quantity,
      input.reason,
      input.note,
      input.meta.staffUserId,
      input.meta.ip,
    );
  }

  reserve(
    tx: Transaction,
    input: {
      productId: string;
      variantId: string | null;
      quantity: number;
      allowBackorder: boolean;
    },
  ) {
    return this.inventory.reserve(tx, input);
  }

  consumeReservation(
    tx: Transaction,
    reservation: {
      id: string;
      productId: string;
      variantId: string | null;
      quantity: number;
    },
    orderNumber: string,
    orderId: string,
  ) {
    return this.inventory.consumeReservation(
      tx,
      reservation,
      orderNumber,
      orderId,
    );
  }

  releaseReservation(
    tx: Transaction,
    reservation: {
      id: string;
      productId: string;
      variantId: string | null;
      quantity: number;
    },
  ) {
    return this.inventory.releaseReservation(tx, reservation);
  }

  /**
   * Deducts everything the order still holds. The caller must have locked the
   * order row, so a payment, a confirm and an expiry cannot use the same hold.
   */
  async consumeForOrder(
    tx: Transaction,
    order: { id: string; orderNumber: string },
  ): Promise<void> {
    for (const hold of await this.inventory.heldForOrder(tx, order.id)) {
      const taken = await this.inventory.consumeReservation(
        tx,
        hold,
        order.orderNumber,
        order.id,
      );
      if (taken && hold.orderItemId) {
        await this.inventory.markStockTaken(
          tx,
          hold.orderItemId,
          hold.quantity,
        );
      }
    }
  }

  /**
   * Frees everything the order still holds. Same locking rule as
   * `consumeForOrder`. Returns the products to `announce` after commit.
   */
  async releaseForOrder(tx: Transaction, orderId: string): Promise<string[]> {
    const held = await this.inventory.heldForOrder(tx, orderId);
    for (const hold of held) {
      await this.inventory.releaseReservation(tx, hold);
    }
    return held.map((hold) => hold.productId);
  }

  holdDeadline(tx: Transaction, orderId: string) {
    return this.inventory.holdDeadline(tx, orderId);
  }

  setHoldDeadline(tx: Transaction, orderId: string, expiresAt: Date | null) {
    return this.inventory.setHoldDeadline(tx, orderId, expiresAt);
  }

  returnStock(
    tx: Transaction,
    input: {
      productId: string;
      variantId: string | null;
      quantity: number;
    },
    orderNumber: string,
    orderId: string,
    staffUserId: string | null,
    reason?: 'Order cancelled' | 'Returned',
  ) {
    return this.inventory.returnStock(
      tx,
      input,
      orderNumber,
      orderId,
      staffUserId,
      reason,
    );
  }

  availableQty(tx: Transaction, productId: string, variantId: string | null) {
    return this.inventory.availableQty(tx, productId, variantId);
  }

  /** Stock on sale changed. Call after commit, so the shop cannot cache the old number. */
  announce(productIds: Iterable<string>) {
    for (const id of new Set(productIds)) {
      const event: CatalogChangedEvent = {
        entity: 'product',
        id,
        action: 'updated',
      };
      this.events.emit(CATALOG_CHANGED, event);
    }
  }

  emit(locked: LockedStock) {
    const catalog: CatalogChangedEvent = {
      entity: 'product',
      id: locked.productId,
      action: 'updated',
    };
    this.events.emit(CATALOG_CHANGED, catalog);
    const change: StockChangedEvent = {
      productId: locked.productId,
      variantId: locked.variantId,
      quantityAfter: locked.stockQty,
      lowStockAt: locked.lowStockAt,
    };
    this.events.emit(STOCK_CHANGED, change);
    const available = locked.stockQty - locked.reservedQty;
    if (available > 0 && available <= locked.lowStockAt) {
      this.events.emit(STOCK_LOW, change);
    }
  }
}
