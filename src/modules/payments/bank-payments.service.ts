import { HttpStatus, Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import { normalizeEtPhone } from '../../common/phone/normalize-et-phone.js';
import { writeAudit } from '../../common/audit/write-audit.js';
import { MediaService } from '../media/media.service.js';
import type { StaffWriteMeta } from '../orders/orders.types.js';
import { InventoryService } from '../inventory/inventory.service.js';
import type {
  ConfirmReceiptBody,
  StartReceiptBody,
  SubmitReferenceBody,
} from './dto/bank.body.js';
import { PaymentsRepository } from './payments.repository.js';
import { PaymentsService } from './payments.service.js';

@Injectable()
export class BankPaymentsService {
  constructor(
    private readonly payments: PaymentsRepository,
    private readonly settlement: PaymentsService,
    private readonly media: MediaService,
    private readonly inventory: InventoryService,
  ) {}

  async startReceipt(orderNumber: string, body: StartReceiptBody) {
    const { payment } = await this.requireBank(orderNumber, body.phone);
    await this.assertNoProof(payment.id);
    return this.media.startPrivateReceipt(body.mimeType, body.byteSize, payment.id);
  }

  async confirmReceipt(orderNumber: string, body: ConfirmReceiptBody) {
    const { order, payment } = await this.requireBank(orderNumber, body.phone);
    await this.assertNoProof(payment.id);
    const media = await this.media.confirmPrivateReceipt(body.mediaId, payment.id);
    await this.payments.transaction(async (tx) => {
      await this.payments.attachReceipt(tx, payment.id, media.id);
      await this.payments.insertBankReceipt(tx, {
        paymentId: payment.id,
        orderId: order.id,
        mediaId: media.id,
        payerName: body.payerName ?? null,
        bankName: body.bankName ?? null,
        transferReference: body.transferReference ?? null,
        amountEtb: payment.amountEtb,
      });
    });
    return { uploaded: true, orderNumber };
  }

  async submitReference(orderNumber: string, body: SubmitReferenceBody) {
    const { order, payment } = await this.requireBank(orderNumber, body.phone);
    await this.assertNoProof(payment.id);
    await this.payments.transaction(async (tx) => {
      await this.payments.insertBankReceipt(tx, {
        paymentId: payment.id,
        orderId: order.id,
        mediaId: null,
        payerName: body.payerName ?? null,
        bankName: body.bankName,
        transferReference: body.transferReference,
        amountEtb: payment.amountEtb,
      });
    });
    return { uploaded: true, orderNumber };
  }

  async receiptUrl(paymentId: string) {
    const payment = await this.payments.findPaymentById(paymentId);
    const receipt = payment ? await this.payments.findBankReceipt(paymentId) : null;
    if (!payment || !receipt) {
      throw new AppError(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND, 'No payment proof has been submitted.');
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
      throw new AppError(ErrorCode.BAD_REQUEST, HttpStatus.BAD_REQUEST, 'This payment is not a bank transfer.');
    }
    if (payment.status === 'success') return { approved: true };
    if (payment.status !== 'awaiting_verification') {
      throw new AppError(ErrorCode.CONFLICT, HttpStatus.CONFLICT, 'This receipt is not waiting for review.');
    }
    const receipt = await this.payments.findBankReceipt(payment.id);
    if (!payment.receiptMediaId && !receipt?.transferReference) {
      throw new AppError(ErrorCode.BAD_REQUEST, HttpStatus.BAD_REQUEST, 'Submit a receipt or transaction ID before approving.');
    }
    await this.settlement.settleOffline(payment.id, {
      gatewayMethod: 'bank_transfer',
      staffUserId: meta.staffUserId,
    });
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
    if (payment.method !== 'BANK_TRANSFER' || payment.status !== 'awaiting_verification') {
      throw new AppError(ErrorCode.CONFLICT, HttpStatus.CONFLICT, 'This receipt cannot be rejected.');
    }
    await this.payments.transaction(async (tx) => {
      const reservations = await this.payments.listHeldReservations(tx, payment.orderId);
      for (const reservation of reservations) {
        await this.inventory.releaseReservation(tx, reservation);
      }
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
      throw new AppError(ErrorCode.VALIDATION_FAILED, HttpStatus.BAD_REQUEST, 'Enter the phone used at checkout.');
    }
    const order = await this.payments.findOrderByNumber(orderNumber);
    if (!order || order.phone !== phone) {
      throw new AppError(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND, 'That order was not found.');
    }
    const payment = await this.payments.findLatestPayment(order.id);
    if (!payment || payment.method !== 'BANK_TRANSFER') {
      throw new AppError(ErrorCode.BAD_REQUEST, HttpStatus.BAD_REQUEST, 'This order is not a bank transfer.');
    }
    if (payment.status !== 'awaiting_verification') {
      throw new AppError(ErrorCode.CONFLICT, HttpStatus.CONFLICT, 'This payment is not waiting for a receipt.');
    }
    return { order, payment };
  }

  private async requirePayment(id: string) {
    const payment = await this.payments.findPaymentById(id);
    if (!payment) {
      throw new AppError(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND, 'That payment was not found.');
    }
    return payment;
  }
}
