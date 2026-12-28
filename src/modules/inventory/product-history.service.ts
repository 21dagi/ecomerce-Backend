import { HttpStatus, Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import type { ProductHistoryQuery } from './dto/product-history.query.js';
import type { StockReason } from './inventory.repository.js';
import { ProductHistoryRepository } from './product-history.repository.js';
import { receiptLabel } from './restock.service.js';

const PAGE_SIZE = 25;

/** Everything that changed a product's stock: who, when, how many and why. */
@Injectable()
export class ProductHistoryService {
  constructor(private readonly history: ProductHistoryRepository) {}

  async get(
    productId: string,
    query: ProductHistoryQuery,
    /** Customer names need the permission to read orders. */
    showCustomers: boolean,
  ) {
    const product = await this.history.findProduct(productId);
    if (!product) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'That product was not found.',
      );
    }
    const [totals, rows] = await Promise.all([
      this.history.totals(productId),
      this.history.list(productId, query, PAGE_SIZE),
    ]);
    const units = (...reasons: StockReason[]) =>
      totals
        .filter((row) => reasons.includes(row.reason))
        .reduce((sum, row) => sum + row.units, 0);
    const count = (...reasons: StockReason[]) =>
      totals
        .filter((row) => reasons.includes(row.reason))
        .reduce((sum, row) => sum + row.rows, 0);
    const counts = {
      all: totals.reduce((sum, row) => sum + row.rows, 0),
      added: count('Received', 'Returned'),
      sold: count('Order', 'Order cancelled'),
      other: count('Damaged', 'Count correction', 'Product edit'),
    };

    return {
      product: {
        id: product.id,
        name: product.name,
        sku: product.sku,
        createdAt: product.createdAt.toISOString(),
      },
      summary: {
        inStock: product.stockQty,
        reserved: product.reservedQty,
        added: units('Received', 'Returned'),
        // Cancelled orders gave their units back, so they are not sales.
        sold: 0 - units('Order', 'Order cancelled'),
        other: units('Damaged', 'Count correction', 'Product edit'),
      },
      counts,
      page: query.page,
      pageSize: PAGE_SIZE,
      total: counts[query.type],
      items: rows.map((row) => ({
        id: row.id,
        name: row.name,
        sku: row.sku,
        delta: row.delta,
        after: row.quantityAfter,
        reason: row.reason,
        // The note of an order row repeats its number.
        note: row.orderNumber ? '' : (row.note ?? ''),
        at: row.createdAt.toISOString(),
        staffName: row.staffName ?? '',
        orderNumber: row.orderNumber ?? '',
        customerName: showCustomers ? (row.customerName ?? '') : '',
        receiptNumber:
          row.receiptNumber === null ? '' : receiptLabel(row.receiptNumber),
      })),
    };
  }
}
