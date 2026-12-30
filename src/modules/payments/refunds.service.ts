import { HttpStatus, Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import { compareMoney, toMoney } from '../../common/money/etb.js';
import type { Transaction } from '../../database/database.client.js';
import { writeAudit } from '../../common/audit/write-audit.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { MediaService } from '../media/media.service.js';
import { canRequestRefund } from '../orders/order-stage.js';
import type { StaffWriteMeta } from '../orders/orders.types.js';
import type { CompleteRefundBody } from './dto/refund.body.js';
import { isOpenRefund, refundableEtb } from './refund-options.js';
import { RefundsRepository } from './refunds.repository.js';

@Injectable()
export class RefundsService {
  constructor(
    private readonly refunds: RefundsRepository,
    private readonly inventory: InventoryService,
    private readonly media: MediaService,
  ) {}

  /** `showAccounts`: only who pays sees full account numbers. */
  async list(showAccounts: boolean) {
    const rows = await this.refunds.list();
    return {
      items: rows.map(
        ({ refund, order, payment, reviewedBy, items, photos }) => ({
          id: refund.id,
          orderId: refund.orderId,
          orderNumber: order.orderNumber,
          customerName: order.customerName,
          phone: order.phone,
          deliveredAt: order.deliveredAt?.toISOString() ?? null,
          amountEtb: toMoney(refund.amountEtb),
          paidEtb: toMoney(payment.amountEtb),
          paymentMethod: payment.method,
          paymentReference: payment.reference ?? '',
          reason: refund.reason,
          details: refund.details ?? '',
          status: refund.status,
          /** The tab it belongs to. */
          queue: refundQueue(refund),
          /** False: staff or the system made it, so there is no bank account. */
          byCustomer: refund.customerId !== null,
          bank: refund.accountNumber
            ? {
                code: refund.bankCode ?? '',
                name: refund.bankName ?? '',
                accountName: refund.accountName ?? '',
                accountNumber: showAccounts
                  ? refund.accountNumber
                  : maskAccount(refund.accountNumber),
              }
            : null,
          items: items.map((item) => ({
            productName: item.productName,
            variantName: item.variantName,
            quantity: item.quantity,
            amountEtb: toMoney(item.amountEtb),
          })),
          canRestock: items.some((item) => item.stockTaken > 0),
          restocked: refund.restocked,
          photos,
          rejectionReason: refund.rejectionReason ?? '',
          reviewedBy,
          reviewedAt: refund.reviewedAt?.toISOString() ?? null,
          chapaRefundId: refund.gatewayRefundId ?? '',
          requestedAt: refund.requestedAt.toISOString(),
          refundedAt: refund.refundedAt?.toISOString() ?? null,
        }),
      ),
    };
  }

  /** Links that work for two minutes. */
  async photos(id: string) {
    const ids = await this.refunds.photoIds(id);
    return {
      items: await Promise.all(
        ids.map((mediaId) => this.media.signedPrivateUpload('refund', mediaId)),
      ),
    };
  }

  async accept(id: string, meta: StaffWriteMeta) {
    return this.review(id, 'accepted', ['requested'], '', meta);
  }

  /** Also after it was accepted, for example when the item never came back. */
  async reject(id: string, reason: string, meta: StaffWriteMeta) {
    return this.review(id, 'rejected', ['requested', 'accepted'], reason, meta);
  }

  async request(
    orderNumber: string,
    amountEtb: string,
    reason: string,
    meta: StaffWriteMeta,
  ) {
    return this.refunds.transaction((tx) =>
      this.requestInTx(tx, orderNumber, amountEtb, reason, meta, false),
    );
  }

  async requestFullOnCancel(
    tx: Transaction,
    orderNumber: string,
    reason: string,
    meta: StaffWriteMeta,
  ) {
    const order = await this.refunds.findOrderByNumber(tx, orderNumber);
    if (!order || order.paymentStatus !== 'success') return null;
    const payment = await this.refunds.latestSuccessPayment(tx, order.id);
    if (!payment) return null;
    const existing = await this.refunds.forOrder(tx, order.id);
    const open = existing.find((refund) => isOpenRefund(refund.status));
    if (open) return open;
    const left = refundableEtb(payment.amountEtb, existing);
    if (compareMoney(left, '0.00') === 0) return null;
    return this.requestInTx(tx, orderNumber, left, reason, meta, true);
  }

  /** Money that arrived for an order already cancelled. No staff member asked for it. */
  async requestForLatePayment(
    tx: Transaction,
    order: { id: string },
    payment: { id: string; amountEtb: string },
  ) {
    if ((await this.refunds.forOrder(tx, order.id)).length > 0) return;
    const reason = 'Paid after the order was cancelled';
    const created = await this.refunds.insert(tx, {
      orderId: order.id,
      paymentId: payment.id,
      amountEtb: toMoney(payment.amountEtb),
      reason,
    });
    await this.refunds.insertRefundEvent(tx, {
      refundId: created.id,
      type: 'requested',
      detail: reason,
    });
    await this.refunds.insertOrderEvent(tx, {
      orderId: order.id,
      type: 'refund-requested',
      detail: reason,
      staffUserId: null,
    });
  }

  /** Records that the money was sent. Staff send it themselves. */
  async complete(id: string, body: CompleteRefundBody, meta: StaffWriteMeta) {
    const { chapaRefundId, restock } = body;
    const restocked = await this.refunds.transaction(async (tx) => {
      const refund = await this.requireLocked(tx, id);
      if (refundQueue(refund) !== 'to_pay') {
        throw invalid(
          refund.status === 'requested'
            ? 'Accept this refund first.'
            : 'This refund is already closed.',
        );
      }
      const orderNumber = await this.refunds.orderNumber(tx, refund.orderId);
      const productIds = restock
        ? await this.restock(tx, refund, orderNumber, meta)
        : [];
      await this.refunds.update(tx, id, {
        status: 'refunded',
        gatewayRefundId: chapaRefundId,
        refundedBy: meta.staffUserId,
        refundedAt: new Date(),
        restocked: productIds.length > 0,
      });
      await this.refunds.insertRefundEvent(tx, {
        refundId: id,
        type: 'refunded',
        detail: chapaRefundId,
        staffUserId: meta.staffUserId,
      });
      await this.refunds.insertOrderEvent(tx, {
        orderId: refund.orderId,
        type: 'refunded',
        detail: chapaRefundId,
        staffUserId: meta.staffUserId,
      });
      await writeAudit(tx, {
        staffUserId: meta.staffUserId,
        action: 'refund.complete',
        entity: 'refund',
        entityId: id,
        before: { status: refund.status },
        after: {
          status: 'refunded',
          chapaRefundId,
          restocked: productIds.length > 0,
        },
        ip: meta.ip,
      });
      await this.refunds.insertOutbox(tx, 'refund.completed', {
        orderId: refund.orderId,
        orderNumber,
      });
      return productIds;
    });
    this.inventory.announce(restocked);
    return { id, status: 'refunded', chapaRefundId };
  }

  /** Never more than was taken from stock for the order. */
  private async restock(
    tx: Transaction,
    refund: { id: string; orderId: string },
    orderNumber: string,
    meta: StaffWriteMeta,
  ): Promise<string[]> {
    const back: string[] = [];
    for (const item of await this.refunds.itemsWithStock(tx, refund.id)) {
      const quantity = Math.min(item.quantity, item.stockTaken);
      const returned = await this.inventory.returnStock(
        tx,
        { productId: item.productId, variantId: item.variantId, quantity },
        orderNumber,
        refund.orderId,
        meta.staffUserId,
        'Returned',
      );
      if (!returned) continue;
      await this.refunds.setStockTaken(
        tx,
        item.orderItemId,
        item.stockTaken - quantity,
      );
      back.push(item.productId);
    }
    return back;
  }

  private async review(
    id: string,
    status: 'accepted' | 'rejected',
    from: string[],
    reason: string,
    meta: StaffWriteMeta,
  ) {
    return this.refunds.transaction(async (tx) => {
      const refund = await this.requireLocked(tx, id);
      if (!refund.customerId || !from.includes(refund.status)) {
        throw invalid('Someone already decided on this refund.');
      }
      await this.refunds.update(tx, id, {
        status,
        reviewedBy: meta.staffUserId,
        reviewedAt: new Date(),
        rejectionReason: reason || null,
      });
      await this.refunds.insertRefundEvent(tx, {
        refundId: id,
        type: status,
        detail: reason,
        staffUserId: meta.staffUserId,
      });
      await this.refunds.insertOrderEvent(tx, {
        orderId: refund.orderId,
        type: status === 'accepted' ? 'refund-accepted' : 'refund-rejected',
        detail: reason,
        staffUserId: meta.staffUserId,
      });
      await writeAudit(tx, {
        staffUserId: meta.staffUserId,
        action: status === 'accepted' ? 'refund.accept' : 'refund.reject',
        entity: 'refund',
        entityId: id,
        before: { status: refund.status },
        after: { status, ...(reason ? { reason } : {}) },
        ip: meta.ip,
      });
      await this.refunds.insertOutbox(tx, `refund.${status}`, {
        orderId: refund.orderId,
      });
      return { id, status };
    });
  }

  private async requireLocked(tx: Transaction, id: string) {
    const refund = await this.refunds.lock(tx, id);
    if (!refund) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'That refund was not found.',
      );
    }
    return refund;
  }

  private async requestInTx(
    tx: Transaction,
    orderNumber: string,
    amountEtb: string,
    reason: string,
    meta: StaffWriteMeta,
    fromCancel: boolean,
  ) {
    const order = await this.refunds.findOrderByNumber(tx, orderNumber);
    if (!order) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'That order was not found.',
      );
    }
    const existing = await this.refunds.forOrder(tx, order.id);
    if (existing.some((refund) => isOpenRefund(refund.status))) {
      throw invalid('This order already has an open refund.');
    }
    if (
      !fromCancel &&
      !canRequestRefund({
        stage: order.stage,
        paymentStatus: order.paymentStatus,
        hasOpenOrCompletedRefund: false,
      })
    ) {
      throw new AppError(
        ErrorCode.REFUND_INVALID,
        HttpStatus.CONFLICT,
        'This order cannot be refunded yet.',
      );
    }
    const payment = await this.refunds.latestSuccessPayment(tx, order.id);
    if (!payment) {
      throw new AppError(
        ErrorCode.REFUND_INVALID,
        HttpStatus.CONFLICT,
        'Only a paid order can be refunded.',
      );
    }
    let amount: string;
    try {
      amount = toMoney(amountEtb);
    } catch {
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        HttpStatus.BAD_REQUEST,
        'Enter a refund amount in birr.',
      );
    }
    if (compareMoney(amount, '0.00') <= 0) {
      throw new AppError(
        ErrorCode.REFUND_INVALID,
        HttpStatus.BAD_REQUEST,
        'The refund amount must be greater than zero.',
      );
    }
    if (compareMoney(amount, refundableEtb(payment.amountEtb, existing)) > 0) {
      throw new AppError(
        ErrorCode.REFUND_INVALID,
        HttpStatus.BAD_REQUEST,
        'The refund cannot exceed the amount paid.',
      );
    }
    const created = await this.refunds.insert(tx, {
      orderId: order.id,
      paymentId: payment.id,
      amountEtb: amount,
      reason,
      requestedBy: meta.staffUserId,
    });
    await this.refunds.insertRefundEvent(tx, {
      refundId: created.id,
      type: 'requested',
      detail: reason,
      staffUserId: meta.staffUserId,
    });
    await this.refunds.insertOrderEvent(tx, {
      orderId: order.id,
      type: 'refund-requested',
      detail: reason,
      staffUserId: meta.staffUserId,
    });
    await writeAudit(tx, {
      staffUserId: meta.staffUserId,
      action: 'refund.request',
      entity: 'refund',
      entityId: created.id,
      after: { amountEtb: amount, reason },
      ip: meta.ip,
    });
    return created;
  }
}

type RefundQueue = 'new' | 'to_pay' | 'refunded' | 'rejected';

/** Refunds made by staff or by a cancellation need no decision. */
function refundQueue(refund: {
  status: 'requested' | 'accepted' | 'refunded' | 'rejected';
  customerId: string | null;
}): RefundQueue {
  if (refund.status === 'requested')
    return refund.customerId ? 'new' : 'to_pay';
  return refund.status === 'accepted' ? 'to_pay' : refund.status;
}

function maskAccount(number: string): string {
  return `•••• ${number.slice(-4)}`;
}

function invalid(message: string) {
  return new AppError(ErrorCode.REFUND_INVALID, HttpStatus.CONFLICT, message);
}
