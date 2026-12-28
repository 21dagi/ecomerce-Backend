import { HttpStatus, Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import type { stockReceipts } from '../../database/schema/index.js';
import type { RestockBody } from './dto/restock.body.js';
import { NO_BRAND, type RestockProductsQuery } from './dto/restock.query.js';
import {
  InventoryRepository,
  type LockedStock,
} from './inventory.repository.js';
import { InventoryService, type StockWriteMeta } from './inventory.service.js';
import { RESTOCK_ROWS, RestockRepository } from './restock.repository.js';

type ReceiptRow = typeof stockReceipts.$inferSelect;

/**
 * "Add existing product": more units of something the store already sells.
 *
 * Every restock is one transaction. It writes one receipt, and one stock
 * movement per product that points at it. If any line fails, nothing is saved.
 */
@Injectable()
export class RestockService {
  constructor(
    private readonly restocks: RestockRepository,
    private readonly inventory: InventoryRepository,
    private readonly stock: InventoryService,
  ) {}

  async brands(categoryId: string) {
    const rows = await this.restocks.brandsIn(categoryId);
    return {
      items: rows.map((row) => ({
        id: row.id ?? NO_BRAND,
        name: row.name ?? 'No brand',
        productCount: row.productCount,
      })),
    };
  }

  async products(query: RestockProductsQuery) {
    const rows = await this.restocks.productsIn(query);
    return {
      items: rows.slice(0, RESTOCK_ROWS).map((row) => ({
        ...row,
        variantName: row.variantName ?? '',
        brand: row.brand ?? '',
        image: row.image ?? '',
      })),
      hasMore: rows.length > RESTOCK_ROWS,
    };
  }

  async receipts() {
    const rows = await this.restocks.listReceipts();
    return {
      items: rows.map((row) => ({
        ...row,
        receiptNumber: receiptLabel(row.receiptNumber),
        note: row.note ?? '',
        createdAt: row.createdAt.toISOString(),
      })),
    };
  }

  async restock(body: RestockBody, meta: StockWriteMeta) {
    // Same lock order as checkout, so the two cannot block each other forever.
    const lines = body.items
      .map((item) => ({ ...item, variantId: item.variantId ?? null }))
      .sort(
        (left, right) =>
          left.productId.localeCompare(right.productId) ||
          (left.variantId ?? '').localeCompare(right.variantId ?? ''),
      );
    const note = body.note || null;

    const saved = await this.inventory.transaction(async (tx) => {
      const receipt = await this.restocks.insertReceipt(tx, {
        requestId: body.requestId,
        note,
        lineCount: lines.length,
        unitCount: lines.reduce((sum, line) => sum + line.quantity, 0),
        staffUserId: meta.staffUserId,
      });
      if (!receipt) {
        const first = await this.restocks.findByRequest(tx, body.requestId);
        return { receipt: first!, changed: [], repeated: true };
      }

      const changed: LockedStock[] = [];
      for (const line of lines) {
        const locked = await this.inventory.lockProduct(
          tx,
          line.productId,
          line.variantId,
        );
        if (!locked) throw missing(line.productId);
        if (!line.variantId && locked.hasVariants) {
          throw new AppError(
            ErrorCode.CONFLICT,
            HttpStatus.CONFLICT,
            `${locked.name} is sold by variant. Add stock to a variant.`,
            { productId: line.productId },
          );
        }
        // Added to the quantity just locked, so a sale made while the form
        // was open is not overwritten.
        changed.push(
          await this.inventory.setQuantity(
            tx,
            locked,
            locked.stockQty + line.quantity,
            'Received',
            note,
            meta.staffUserId,
            meta.ip,
            receipt.id,
          ),
        );
      }
      return { receipt, changed, repeated: false };
    });

    for (const change of saved.changed) this.stock.emit(change);
    return {
      receipt: toReceipt(saved.receipt),
      repeated: saved.repeated,
      items: saved.changed.map((change) => ({
        productId: change.productId,
        variantId: change.variantId,
        stockQty: change.stockQty,
      })),
    };
  }
}

export function receiptLabel(receiptNumber: number): string {
  return `RCV-${receiptNumber}`;
}

function toReceipt(row: ReceiptRow) {
  return {
    id: row.id,
    receiptNumber: receiptLabel(row.receiptNumber),
    lineCount: row.lineCount,
    unitCount: row.unitCount,
    createdAt: row.createdAt.toISOString(),
  };
}

function missing(productId: string) {
  return new AppError(
    ErrorCode.NOT_FOUND,
    HttpStatus.NOT_FOUND,
    'A product in this list no longer exists. Refresh and try again.',
    { productId },
  );
}
