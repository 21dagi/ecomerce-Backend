import { HttpStatus, Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import { normalizeEtPhone } from '../../common/phone/normalize-et-phone.js';
import { writeAudit } from '../../common/audit/write-audit.js';
import { MediaService } from '../media/media.service.js';
import type { Transaction } from '../../database/database.client.js';
import type { bankAccounts, orders } from '../../database/schema/index.js';
import type { StaffWriteMeta } from '../orders/orders.types.js';
import { InventoryService } from '../inventory/inventory.service.js';
import type {
  ConfirmReceiptBody,
  StartReceiptBody,
  SubmitReferenceBody,
} from './dto/bank.body.js';
import { isUniqueViolation } from '../../common/errors/postgres-error.js';
import { BankAccountsService } from './bank-accounts.service.js';
import { normalizeReference, referenceRule } from './bank-reference.js';
import { paymentSessionState } from './payment-session.js';
import { PaymentsRepository } from './payments.repository.js';
import { PaymentsService } from './payments.service.js';

@Injectable()
export class BankPaymentsService {
  constructor(
    private readonly payments: PaymentsRepository,
    private readonly settlement: PaymentsService,
    private readonly media: MediaService,
    private readonly inventory: InventoryService,
    private readonly accounts: BankAccountsService,
  ) {}

  async startReceipt(orderNumber: string, body: StartReceiptBody) {
    const { payment } = await this.requireBank(orderNumber, body.phone);
    await this.assertNoProof(payment.id);
    return this.media.startPrivateReceipt(
      body.mimeType,
      body.byteSize,
      payment.id,
    );
  }

  async confirmReceipt(orderNumber: string, body: ConfirmReceiptBody) {
    const { order, payment } = await this.requireBank(orderNumber, body.phone);
    await this.assertNoProof(payment.id);
    const account = await this.accounts.requireActive(body.bankAccountId);
    const media = await this.media.confirmPrivateReceipt(
      body.mediaId,
      payment.id,
    );
    await this.payments.transaction(async (tx) => {
      await this.startReview(tx, order.id, payment.id);
      await this.payments.attachReceipt(tx, payment.id, media.id);
      await this.payments.insertBankReceipt(tx, {
        paymentId: payment.id,
        orderId: order.id,
        mediaId: media.id,
        payerName: body.payerName ?? null,
        ...paidInto(account),
        transferReference: null,
        amountEtb: payment.amountEtb,
      });
    });
    return { uploaded: true, orderNumber };
  }

  async submitReference(orderNumber: string, body: SubmitReferenceBody) {
    const { order, payment } = await this.requireBank(orderNumber, body.phone);
    await this.assertNoProof(payment.id);
    const account = await this.accounts.requireActive(body.bankAccountId);
    const transferReference = normalizeReference(
      account.bankCode,
      body.transferReference,
    );
    if (!transferReference) {
      const { example } = referenceRule(account.bankCode);
      throw new AppError(
        ErrorCode.PAYMENT_REFERENCE_INVALID,
        HttpStatus.BAD_REQUEST,
        `This does not look like a ${account.bankName} transaction ID.${example ? ` It looks like ${example}.` : ''}`,
      );
    }
    try {
      await this.payments.transaction(async (tx) => {
        await this.startReview(tx, order.id, payment.id);
        await this.payments.insertBankReceipt(tx, {
          paymentId: payment.id,
          orderId: order.id,
          mediaId: null,
          payerName: body.payerName ?? null,
          ...paidInto(account),
          transferReference,
          amountEtb: payment.amountEtb,
        });
      });
    } catch (error) {
      if (!isUniqueViolation(error, 'bank_receipts_reference_key')) throw error;
      throw new AppError(
        ErrorCode.PAYMENT_REFERENCE_USED,
        HttpStatus.CONFLICT,
        'This transaction ID was already used for another order. Check it, or contact support.',
      );
    }
    return { uploaded: true, orderNumber };
  }

  async receiptUrl(paymentId: string) {
    const payment = await this.payments.findPaymentById(paymentId);
    const receipt = payment
      ? await this.payments.findBankReceipt(paymentId)
      : null;
    if (!payment || !receipt) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'No payment proof has been submitted.',
      );
    }
    if (!payment.receiptMediaId) {
      return {
        url: null,
        bankName: receipt.bankName,
        transferReference: receipt.transferReference,
      };
    }
    return {
      url: await this.media.signedPrivateUrl(payment.receiptMediaId),
      bankName: receipt.bankName,
      transferReference: receipt.transferReference,
    };
  }

  async approve(paymentId: string, meta: StaffWriteMeta) {
    const payment = await this.requirePayment(paymentId);
    if (payment.method !== 'BANK_TRANSFER') {
      throw new AppError(
        ErrorCode.BAD_REQUEST,
        HttpStatus.BAD_REQUEST,
        'This payment is not a bank transfer.',
      );
    }
    if (payment.status === 'success') return { approved: true };
    if (payment.status !== 'awaiting_verification') {
      throw new AppError(
        ErrorCode.CONFLICT,
        HttpStatus.CONFLICT,
        'This receipt is not waiting for review.',
      );
    }
    const receipt = await this.payments.findBankReceipt(payment.id);
    if (!payment.receiptMediaId && !receipt?.transferReference) {
      throw new AppError(
        ErrorCode.BAD_REQUEST,
        HttpStatus.BAD_REQUEST,
        'Submit a receipt or transaction ID before approving.',
      );
    }
    const settled = await this.settlement.settleOffline(payment.id, {
      gatewayMethod: 'bank_transfer',
      staffUserId: meta.staffUserId,
    });
    if (!settled) {
      throw new AppError(
        ErrorCode.CONFLICT,
        HttpStatus.CONFLICT,
        'This order changed. Refresh and check it again.',
      );
    }
    await this.payments.transaction(async (tx) => {
      await writeAudit(tx, {
        staffUserId: meta.staffUserId,
        action: 'payment.approve_bank',
        entity: 'payment',
        entityId: payment.id,
        before: { status: payment.status },
        after: { status: 'success' },
        ip: meta.ip,
      });
      await this.payments.reviewBankReceipt(tx, payment.id, {
        decision: 'approved',
        staffUserId: meta.staffUserId,
      });
    });
    return { approved: true };
  }

  async reject(paymentId: string, reason: string, meta: StaffWriteMeta) {
    const payment = await this.requirePayment(paymentId);
    if (
      payment.method !== 'BANK_TRANSFER' ||
      payment.status !== 'awaiting_verification'
    ) {
      throw new AppError(
        ErrorCode.CONFLICT,
        HttpStatus.CONFLICT,
        'This receipt cannot be rejected.',
      );
    }
    const storeMinutes = await this.payments.reservationMinutes();
    await this.payments.transaction(async (tx) => {
      const order = await this.payments.lockOrder(tx, payment.orderId);
      const current = await this.payments.lockPayment(tx, payment.id);
      if (
        order?.stage !== 'new' ||
        current?.status !== 'awaiting_verification'
      ) {
        throw new AppError(
          ErrorCode.CONFLICT,
          HttpStatus.CONFLICT,
          'This receipt cannot be rejected.',
        );
      }
      // The clock was paused during the review, so the customer gets a full
      // payment window to try again. The stock stays held until it ends.
      const minutes = order.paymentMinutes ?? storeMinutes;
      const deadline = new Date(Date.now() + minutes * 60_000);
      await this.payments.setPaymentDeadline(tx, order.id, deadline);
      await this.inventory.setHoldDeadline(tx, order.id, deadline);
      await this.payments.insertOutbox(tx, 'payment.rejected', {
        orderId: order.id,
        orderNumber: order.orderNumber,
        paymentId: payment.id,
      });
      await this.payments.markBankRejected(tx, payment.id, {
        reason,
        staffUserId: meta.staffUserId,
      });
      await this.payments.reviewBankReceipt(tx, payment.id, {
        decision: 'rejected',
        staffUserId: meta.staffUserId,
        note: reason,
      });
      await writeAudit(tx, {
        staffUserId: meta.staffUserId,
        action: 'payment.reject_bank',
        entity: 'payment',
        entityId: payment.id,
        before: { status: payment.status },
        after: { status: 'failed', reason },
        ip: meta.ip,
      });
    });
    return { rejected: true };
  }

  /** Proof is in: stop the payment clock until staff have looked at it. */
  private async startReview(
    tx: Transaction,
    orderId: string,
    paymentId: string,
  ) {
    const order = await this.payments.lockOrder(tx, orderId);
    const latest = await this.payments.latestPaymentTx(tx, orderId);
    if (!order || latest?.id !== paymentId) {
      throw new AppError(
        ErrorCode.CONFLICT,
        HttpStatus.CONFLICT,
        'This payment changed. Refresh and try again.',
      );
    }
    assertProofAllowed(order);
    await this.payments.markAwaitingVerification(tx, paymentId, orderId);
    await this.inventory.setHoldDeadline(tx, orderId, null);
    await this.payments.insertOutbox(tx, 'payment.proof', {
      orderId,
      orderNumber: order.orderNumber,
      paymentId,
    });
  }

  private async assertNoProof(paymentId: string) {
    const existing = await this.payments.findBankReceipt(paymentId);
    if (existing) {
      throw new AppError(
        ErrorCode.CONFLICT,
        HttpStatus.CONFLICT,
        'Payment proof has already been submitted.',
      );
    }
  }

  private async requireBank(orderNumber: string, rawPhone: string) {
    const phone = normalizeEtPhone(rawPhone);
    if (!phone) {
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        HttpStatus.BAD_REQUEST,
        'Enter the phone used at checkout.',
      );
    }
    const order = await this.payments.findOrderByNumber(orderNumber);
    if (!order || order.phone !== phone) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'That order was not found.',
      );
    }
    const payment = await this.payments.findLatestPayment(order.id);
    if (!payment || payment.method !== 'BANK_TRANSFER') {
      throw new AppError(
        ErrorCode.BAD_REQUEST,
        HttpStatus.BAD_REQUEST,
        'This order is not a bank transfer.',
      );
    }
    assertProofAllowed(order);
    return { order, payment };
  }

  private async requirePayment(id: string) {
    const payment = await this.payments.findPaymentById(id);
    if (!payment) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'That payment was not found.',
      );
    }
    return payment;
  }
}

/** `checking` covers older orders that were waiting before any proof was sent. */
function assertProofAllowed(order: typeof orders.$inferSelect): void {
  const state = paymentSessionState(order);
  if (state === 'payable' || state === 'checking') return;
  if (state === 'expired') {
    throw new AppError(
      ErrorCode.PAYMENT_SESSION_EXPIRED,
      HttpStatus.CONFLICT,
      'The time to pay for this order has ended.',
    );
  }
  throw new AppError(
    ErrorCode.CONFLICT,
    HttpStatus.CONFLICT,
    'This payment is not waiting for a receipt.',
  );
}

/** Kept with the proof, so removing the account does not change old payments. */
function paidInto(account: typeof bankAccounts.$inferSelect) {
  return {
    bankCode: account.bankCode,
    bankName: `${account.bankName}, ${account.accountNumber}`,
  };
}
