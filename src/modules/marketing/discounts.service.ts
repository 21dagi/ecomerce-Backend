import { HttpStatus, Injectable } from '@nestjs/common';
import type { NodeRequest, NodeResponse } from '@nestjs/platform-node';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import { compareMoney, percentOf, toMoney } from '../../common/money/etb.js';
import { CartService } from '../cart/cart.service.js';
import { DiscountsRepository } from './discounts.repository.js';
import type { PreviewDiscountBody } from './dto/preview-discount.body.js';

const ADDIs = 'Africa/Addis_Ababa';

@Injectable()
export class DiscountsService {
  constructor(
    private readonly discounts: DiscountsRepository,
    private readonly carts: CartService,
  ) {}

  async preview(
    request: NodeRequest,
    response: NodeResponse,
    body: PreviewDiscountBody,
  ) {
    const code = body.code.trim().toUpperCase();
    const match = await this.discounts.findByCode(code);
    const today = addisToday();
    if (!match || !match.active) reject('This code is not available');
    if (match.startsOn && match.startsOn > today) {
      reject('This code is not active yet');
    }
    if (match.endsOn && match.endsOn < today) reject('This code has ended');
    if (match.usageLimit > 0 && match.usedCount >= match.usageLimit) {
      reject('This code has been used up');
    }
    const subtotal = await this.carts.currentSubtotal(
      request,
      response,
      body.buyNow,
    );
    if (compareMoney(subtotal, match.minOrderEtb) < 0) {
      reject(`Minimum order is ${formatMinOrder(match.minOrderEtb)} ETB`);
    }
    const amountEtb =
      match.kind === 'percent'
        ? percentOf(subtotal, match.value)
        : minMoney(match.value, subtotal);
    return {
      code: match.code,
      amountEtb,
      kind: match.kind,
    };
  }

  /** Load a code before the checkout transaction. */
  async findRow(code: string) {
    return this.discounts.findByCode(code.trim().toUpperCase());
  }

  /** Checkout validation. Does not increment `used_count`. */
  evaluateRow(
    match: NonNullable<Awaited<ReturnType<DiscountsRepository['findByCode']>>>,
    subtotal: string,
  ) {
    const today = addisToday();
    if (!match.active) reject('This code is not available');
    if (match.startsOn && match.startsOn > today) {
      reject('This code is not active yet');
    }
    if (match.endsOn && match.endsOn < today) reject('This code has ended');
    if (match.usageLimit > 0 && match.usedCount >= match.usageLimit) {
      reject('This code has been used up');
    }
    if (compareMoney(subtotal, match.minOrderEtb) < 0) {
      reject(`Minimum order is ${formatMinOrder(match.minOrderEtb)} ETB`);
    }
    const amountEtb =
      match.kind === 'percent'
        ? percentOf(subtotal, match.value)
        : minMoney(match.value, subtotal);
    return {
      id: match.id,
      code: match.code,
      amountEtb,
      kind: match.kind,
    };
  }
}

function reject(message: string): never {
  throw new AppError(ErrorCode.BAD_REQUEST, HttpStatus.BAD_REQUEST, message);
}

function addisToday(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: ADDIs,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function formatMinOrder(value: string): string {
  return Number(value).toLocaleString('en-US');
}

function minMoney(left: string, right: string): string {
  return compareMoney(left, right) <= 0 ? toMoney(left) : toMoney(right);
}
