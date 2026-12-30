import { HttpStatus, Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import { fromCents, toCents } from '../../common/money/etb.js';
import { MediaService } from '../media/media.service.js';
import type {
  CustomerRefundBody,
  StartRefundPhotoBody,
} from './dto/refund.body.js';
import {
  itemRefundEtb,
  refundableEtb,
  refundOptions,
} from './refund-options.js';
import { RefundsRepository } from './refunds.repository.js';

/** Refunds that buyers ask for. Staff decide in `RefundsService`. */
@Injectable()
export class RefundRequestsService {
  constructor(
    private readonly refunds: RefundsRepository,
    private readonly media: MediaService,
  ) {}

  startPhoto(body: StartRefundPhotoBody, customerId: string) {
    return this.media.startPrivateUpload('refund', body, {
      kind: 'customer',
      id: customerId,
    });
  }

  /** The newest order of this product that can still be refunded. */
  async forProduct(customerId: string, productId: string) {
    const orders = await this.refunds.deliveredWithProduct(
      customerId,
      productId,
    );
    for (const order of orders) {
      const facts = await this.refunds.facts(order.id);
      const options = refundOptions({ order, ...facts });
      if (
        facts.items.some(
          (item) => item.productId === productId && options.has(item.id),
        )
      ) {
        return { orderNumber: order.orderNumber };
      }
    }
    return { orderNumber: null };
  }

  async request(
    customerId: string,
    orderNumber: string,
    body: CustomerRefundBody,
  ) {
    // Storage is slow, so it is asked before the order is locked.
    await Promise.all(
      body.photoIds.map((id) =>
        this.media.requirePrivateUpload('refund', id, {
          kind: 'customer',
          id: customerId,
        }),
      ),
    );
    return this.refunds.transaction(async (tx) => {
      const order = await this.refunds.findOrderByNumber(tx, orderNumber);
      if (!order || order.customerId !== customerId) {
        throw new AppError(
          ErrorCode.NOT_FOUND,
          HttpStatus.NOT_FOUND,
          'That order was not found.',
        );
      }
      const facts = await this.refunds.facts(order.id, tx);
      const options = refundOptions({ order, ...facts });
      const lines = body.items.map(({ orderItemId, quantity }) => {
        const item = facts.items.find((row) => row.id === orderItemId);
        const left = options.get(orderItemId)?.quantity ?? 0;
        if (!item || quantity > left) {
          throw invalid(
            left > 0
              ? `You can send back up to ${left} of ${item!.productName}.`
              : 'These items can no longer be refunded.',
          );
        }
        return {
          orderItemId,
          quantity,
          amountEtb: itemRefundEtb({
            unitPriceEtb: item.unitPriceEtb,
            quantity,
            subtotalEtb: order.subtotalEtb,
            discountEtb: order.discountEtb,
          }),
        };
      });
      const wanted = lines.reduce(
        (sum, line) => sum + toCents(line.amountEtb),
        0,
      );
      const amount = Math.min(
        wanted,
        toCents(refundableEtb(facts.paidEtb!, facts.refunds)),
      );
      if (amount <= 0)
        throw invalid('There is nothing to refund for these items.');

      const created = await this.refunds.insert(tx, {
        orderId: order.id,
        paymentId: facts.paymentId!,
        amountEtb: fromCents(amount),
        reason: body.reason,
        customerId,
        details: body.details,
        bankCode: body.bankCode,
        bankName: body.bankName,
        accountName: body.accountName,
        accountNumber: body.accountNumber,
      });
      await this.refunds.insertItems(tx, created.id, lines);
      if (!(await this.refunds.insertPhotos(tx, created.id, body.photoIds))) {
        throw invalid('Add the photos again.');
      }
      await this.refunds.insertRefundEvent(tx, {
        refundId: created.id,
        type: 'requested',
        detail: body.reason,
      });
      await this.refunds.insertOrderEvent(tx, {
        orderId: order.id,
        type: 'refund-requested',
        detail: body.reason,
        staffUserId: null,
      });
      await this.refunds.insertOutbox(tx, 'refund.requested', {
        orderId: order.id,
        orderNumber: order.orderNumber,
      });
      return { id: created.id, amountEtb: created.amountEtb };
    });
  }
}

function invalid(message: string) {
  return new AppError(ErrorCode.REFUND_INVALID, HttpStatus.CONFLICT, message);
}
