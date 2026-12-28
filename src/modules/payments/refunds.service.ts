import { HttpStatus, Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import { compareMoney, toMoney } from '../../common/money/etb.js';
import type { Transaction } from '../../database/database.client.js';
import { writeAudit } from '../../common/audit/write-audit.js';
import { canRequestRefund } from '../orders/order-stage.js';
import type { StaffWriteMeta } from '../orders/orders.types.js';
import { RefundsRepository } from './refunds.repository.js';

@Injectable()
export class RefundsService {
  constructor(private readonly refunds: RefundsRepository) {}

  async list() {
    const rows = await this.refunds.list();
    return {
      items: rows.map((row) => ({
        id: row.id,
        orderId: row.orderId,
        amountEtb: toMoney(row.amountEtb),
        reason: row.reason,
        status: row.status,
        chapaRefundId: row.gatewayRefundId ?? '',
        requestedAt: row.requestedAt.toISOString(),
        refundedAt: row.refundedAt?.toISOString() ?? null,
      })),
    };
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
    const existing = await this.refunds.findAnyForOrder(tx, order.id);
    if (existing) return existing;
    const payment = await this.refunds.latestSuccessPayment(tx, order.id);
    if (!payment) return null;
    return this.requestInTx(
      tx,
      orderNumber,
      payment.amountEtb,
      reason,
      meta,
      true,
    );
  }

  /** Money that arrived for an order already cancelled. No staff member asked for it. */
  async requestForLatePayment(
    tx: Transaction,
    order: { id: string },
    payment: { id: string; amountEtb: string },
  ) {
    if (await this.refunds.findAnyForOrder(tx, order.id)) return;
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

  async complete(id: string, chapaRefundId: string, meta: StaffWriteMeta) {
    return this.refunds.transaction(async (tx) => {
      const refund = await this.refunds.findByIdTx(tx, id);
      if (!refund) {
        throw new AppError(
          ErrorCode.NOT_FOUND,
          HttpStatus.NOT_FOUND,
          'That refund was not found.',
        );
      }
      if (refund.status !== 'requested') {
        throw new AppError(
          ErrorCode.REFUND_INVALID,
          HttpStatus.CONFLICT,
          'This refund is already recorded.',
        );
      }
      await this.refunds.markRefunded(tx, id, {
        gatewayRefundId: chapaRefundId,
        staffUserId: meta.staffUserId,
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
        before: { status: 'requested' },
        after: { status: 'refunded', chapaRefundId },
        ip: meta.ip,
      });
      return { id, status: 'refunded', chapaRefundId };
    });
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
    const existing = await this.refunds.findAnyForOrder(tx, order.id);
    if (existing?.status === 'requested' || existing?.status === 'refunded') {
      throw new AppError(
        ErrorCode.REFUND_INVALID,
        HttpStatus.CONFLICT,
        'This order already has a refund.',
      );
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
    if (compareMoney(amount, payment.amountEtb) > 0) {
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
