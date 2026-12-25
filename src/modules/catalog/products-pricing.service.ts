import { HttpStatus, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { addMoney, compareMoney, toMoney } from '../../common/money/etb.js';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import type { CatalogWriteMeta } from './catalog-write.js';
import { CATALOG_CHANGED, type CatalogChangedEvent } from './catalog.events.js';
import type { UpdatePricesBody } from './dto/update-prices.body.js';
import {
  ProductsRepository,
  type ProductPriceLock,
} from './products.repository.js';

type PreparedPrice = {
  current: ProductPriceLock;
  priceEtb: string;
  compareEtb: string;
  costEtb: string | null;
  changed: boolean;
};

/**
 * Admin pricing writes. Staff choose the amounts; the server still validates
 * them. Checkout never trusts these numbers from a shopper.
 */
@Injectable()
export class ProductsPricingService {
  constructor(
    private readonly products: ProductsRepository,
    private readonly events: EventEmitter2,
  ) {}

  async update(body: UpdatePricesBody, meta: CatalogWriteMeta) {
    const seen = new Set<string>();
    for (const item of body.items) {
      if (seen.has(item.id)) {
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          HttpStatus.BAD_REQUEST,
          'Each product can appear only once in a price update.',
        );
      }
      seen.add(item.id);
    }

    const ordered = [...body.items].sort((left, right) =>
      left.id.localeCompare(right.id),
    );

    const prepared = await this.products.transaction(async (tx) => {
      const rows: PreparedPrice[] = [];
      for (const item of ordered) {
        const current = await this.products.lockForPricing(tx, item.id);
        if (!current) {
          throw new AppError(
            ErrorCode.NOT_FOUND,
            HttpStatus.NOT_FOUND,
            'That product was not found.',
          );
        }
        const priceEtb = toMoney(item.priceEtb);
        const compareEtb = toMoney(item.compareEtb);
        const costEtb =
          item.costEtb === undefined
            ? current.costEtb
            : item.costEtb === null
              ? null
              : toMoney(item.costEtb);
        this.assertPrices(current, priceEtb, compareEtb);
        const changed =
          priceEtb !== current.priceEtb ||
          compareEtb !== current.compareEtb ||
          costEtb !== current.costEtb;
        if (changed) {
          await this.products.updatePrices(tx, current.id, {
            priceEtb,
            compareEtb,
            costEtb,
          });
          await this.products.writePriceHistory(tx, {
            productId: current.id,
            priceEtb,
            compareEtb,
            costEtb,
            staffUserId: meta.staffUserId,
          });
          await this.products.recordWrite(
            tx,
            meta,
            { entity: 'product', id: current.id, action: 'updated' },
            {
              before: {
                priceEtb: current.priceEtb,
                compareEtb: current.compareEtb,
                costEtb: current.costEtb,
              },
              after: { priceEtb, compareEtb, costEtb },
            },
          );
        }
        rows.push({ current, priceEtb, compareEtb, costEtb, changed });
      }
      return rows;
    });

    for (const row of prepared) {
      if (!row.changed) continue;
      const event: CatalogChangedEvent = {
        entity: 'product',
        id: row.current.id,
        action: 'updated',
      };
      this.events.emit(CATALOG_CHANGED, event);
    }

    return {
      items: await Promise.all(
        body.items.map(async (item) => this.products.findAdmin(item.id)),
      ),
    };
  }

  private assertPrices(
    current: ProductPriceLock,
    priceEtb: string,
    compareEtb: string,
  ) {
    if (compareMoney(priceEtb, '0.00') < 0) {
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        HttpStatus.BAD_REQUEST,
        'Price cannot be negative.',
      );
    }
    if (current.status === 'active' && compareMoney(priceEtb, '0.00') <= 0) {
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        HttpStatus.BAD_REQUEST,
        `${current.name} needs a price above 0 while it is active.`,
      );
    }
    if (
      compareMoney(compareEtb, '0.00') !== 0 &&
      compareMoney(compareEtb, priceEtb) <= 0
    ) {
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        HttpStatus.BAD_REQUEST,
        'The compare-at price must be higher than the selling price.',
      );
    }
    for (const variant of current.variants) {
      if (!variant.active) continue;
      const sell = addMoney(priceEtb, toMoney(variant.extraEtb));
      if (compareMoney(sell, '0.00') <= 0) {
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          HttpStatus.BAD_REQUEST,
          `${current.name} would leave a variant priced at 0 or less.`,
        );
      }
    }
  }
}
