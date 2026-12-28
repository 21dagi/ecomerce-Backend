import { createHmac, createHash, timingSafeEqual } from 'node:crypto';
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import { compareMoney } from '../../common/money/etb.js';
import { chapaAmount } from './chapa-amount.js';
import { ENV } from '../../config/env.js';
import type { Env } from '../../config/env.schema.js';
import type { Transaction } from '../../database/database.client.js';
import type { orders, payments } from '../../database/schema/index.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { ChapaClient } from './chapa.client.js';
import type { ChapaSnapshot } from './chapa.types.js';
import { isChapaGatewayMethod } from './gateway-method.js';
import { PaymentsRepository } from './payments.repository.js';
import { RefundsService } from './refunds.service.js';

export const PAYMENT_VERIFIED = 'payment.verified';
export const PAYMENT_FAILED = 'payment.failed';
const DUPLICATE_REASON = 'Duplicate payment, refund it in Chapa';

type OrderRow = typeof orders.$inferSelect;
type PaymentRow = typeof payments.$inferSelect;
type SettleInput = {
  gatewayReference: string | null;
  gatewayMethod: string | null;
  mode: 'test' | 'live' | null;
  staffUserId?: string;
  cash?: boolean;
};

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly chapa: ChapaClient,
    private readonly payments: PaymentsRepository,
    private readonly inventory: InventoryService,
    private readonly events: EventEmitter2,
    private readonly refunds: RefundsService,
  ) {}

  localEnabled(): boolean {
    return this.chapa.localEnabled();
  }

  async startCheckout(input: {
    paymentId: string;
    orderId: string;
    orderNumber: string;
    txRef: string;
    amountEtb: string;
    name: string;
    phone: string;
    email?: string | null;
  }): Promise<string> {
    const [firstName, ...rest] = input.name.trim().split(/\s+/);
    let initialized;
    try {
      initialized = await this.chapa.initialize({
        amountEtb: input.amountEtb,
        txRef: input.txRef,
        email: input.email,
        firstName: firstName || input.name,
        lastName: rest.join(' ') || firstName || input.name,
        phone: input.phone,
        returnUrl: checkoutReturnUrl(
          this.env,
          input.txRef,
          input.orderNumber,
        ),
        callbackUrl: checkoutCallbackUrl(this.env),
      });
    } catch (error) {
      throw new AppError(
        ErrorCode.SERVICE_UNAVAILABLE,
        HttpStatus.SERVICE_UNAVAILABLE,
        error instanceof Error
          ? error.message
          : 'Could not start the Chapa payment.',
      );
    }
    await this.payments.setCheckoutUrl(input.paymentId, initialized.checkoutUrl);
    await this.payments.insertChapaSnapshot({
      paymentId: input.paymentId,
      orderId: input.orderId,
      source: 'initialize',
      snapshot: { tx_ref: input.txRef, status: 'pending' },
      raw: initialized.raw,
      httpStatus: initialized.httpStatus,
      txRef: input.txRef,
    });
    return initialized.checkoutUrl;
  }

  async completeLocalPay(orderNumber: string, txRef: string) {
    if (!this.localEnabled()) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'Local test pay is not available.',
      );
    }
    const order = await this.payments.findOrderByNumber(orderNumber);
    if (!order) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'That order was not found.',
      );
    }
    const payment = await this.payments.findLatestPayment(order.id);
    if (!payment || payment.txRef !== txRef) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'That payment was not found.',
      );
    }
    await this.chapa.markLocalPaid(txRef);
    return this.receipt(orderNumber);
  }

  async receipt(orderNumber: string) {
    const order = await this.payments.findOrderByNumber(orderNumber);
    if (!order) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'That order was not found.',
      );
    }
    const payment = await this.payments.findLatestPayment(order.id);
    if (!payment) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'That payment was not found.',
      );
    }
    if (isChapaGatewayMethod(payment.method) && payment.status !== 'success') {
      await this.verifyPending(payment.txRef, 'callback');
    }
    return this.receiptPayload(orderNumber);
  }

  async receiptByTxRef(txRef: string) {
    const payment = await this.payments.findPaymentByTxRef(txRef);
    if (!payment) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'That payment was not found.',
      );
    }
    const order = await this.payments.findOrderById(payment.orderId);
    if (!order) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'That order was not found.',
      );
    }
    if (isChapaGatewayMethod(payment.method) && payment.status !== 'success') {
      // Also for a failed attempt: the order may have expired while the
      // customer was paying, and that money must be recorded.
      await this.verifyPending(txRef, 'callback');
    }
    return this.receiptPayload(order.orderNumber, payment.id);
  }

  async verifyPending(
    txRef: string,
    source: 'verify' | 'callback' | 'webhook',
  ) {
    const payment = await this.payments.findPaymentByTxRef(txRef);
    if (!payment) return null;
    if (payment.status === 'success') return payment;
    // Never opened at Chapa, so there is nothing to ask about.
    if (!payment.checkoutUrl) return payment;

    const verified = await this.chapa.verify(txRef);
    await this.payments.insertChapaSnapshot({
      paymentId: payment.id,
      orderId: payment.orderId,
      source,
      snapshot: verified.snapshot,
      raw: verified.raw,
      httpStatus: verified.httpStatus,
      txRef,
    });

    const status = verified.snapshot.status;
    if (status === 'success') {
      await this.applySuccess(payment.id, verified.snapshot, txRef);
    } else if (status === 'failed/cancelled' || status === 'failed') {
      await this.applyFailure(payment.id, 'Chapa reported a failed payment');
    }
    return this.payments.findPaymentByTxRef(txRef);
  }

  async handleWebhook(input: {
    rawBody: Buffer;
    signature: string | undefined;
    payload: Record<string, unknown>;
  }) {
    const expected = createHmac('sha256', this.env.CHAPA_WEBHOOK_SECRET ?? '')
      .update(input.rawBody)
      .digest('hex');
    const signatureValid = signaturesMatch(input.signature, expected);
    const payloadHash = createHash('sha256').update(input.rawBody).digest('hex');
    const txRef =
      typeof input.payload.tx_ref === 'string' ? input.payload.tx_ref : null;
    const reference =
      typeof input.payload.reference === 'string'
        ? input.payload.reference
        : null;
    const event =
      typeof input.payload.event === 'string'
        ? input.payload.event
        : 'charge.unknown';

    if (!signatureValid) {
      await this.payments.insertWebhookEvent({
        event,
        txRef,
        reference,
        signatureValid: false,
        payloadHash: `${payloadHash}:invalid:${Date.now()}`,
        payload: input.payload,
        headers: { signaturePresent: Boolean(input.signature) },
      });
      throw new AppError(
        ErrorCode.FORBIDDEN,
        HttpStatus.FORBIDDEN,
        'Webhook signature is invalid.',
      );
    }

    const duplicate = await this.payments.findValidWebhookDuplicate(payloadHash);
    if (
      duplicate?.processResult === 'accepted' ||
      duplicate?.processResult === 'duplicate'
    ) {
      return { ok: true, duplicate: true };
    }

    let stored;
    try {
      stored = await this.payments.insertWebhookEvent({
        event,
        txRef,
        reference,
        signatureValid: true,
        payloadHash,
        payload: input.payload,
        headers: { signaturePresent: true },
      });
    } catch {
      return { ok: true, duplicate: true };
    }

    if (!txRef) {
      await this.payments.markWebhookProcessed(stored.id, 'rejected', null);
      return { ok: true };
    }

    const payment = await this.payments.findPaymentByTxRef(txRef);
    if (!payment) {
      await this.payments.markWebhookProcessed(stored.id, 'rejected', null);
      return { ok: true };
    }

    if (payment.status === 'success') {
      await this.payments.markWebhookProcessed(
        stored.id,
        'duplicate',
        payment.id,
      );
      return { ok: true, duplicate: true };
    }

    await this.payments.insertChapaSnapshot({
      paymentId: payment.id,
      orderId: payment.orderId,
      source: 'webhook',
      snapshot: input.payload as ChapaSnapshot,
      raw: input.payload,
      txRef,
    });

    const verified = await this.verifyPending(txRef, 'webhook');
    const accepted = verified?.status === 'success';
    await this.payments.markWebhookProcessed(
      stored.id,
      accepted ? 'accepted' : 'rejected',
      payment.id,
    );
    return { ok: true };
  }

  private async receiptPayload(orderNumber: string, paymentId?: string) {
    const order = await this.payments.findOrderByNumber(orderNumber);
    const payment = paymentId
      ? await this.payments.findPaymentById(paymentId)
      : order
        ? await this.payments.findLatestPayment(order.id)
        : null;
    if (!order || !payment) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'That order was not found.',
      );
    }
    const snapshot = await this.payments.latestSuccessSnapshot(payment.id);
    const [firstName, ...rest] = order.customerName.trim().split(/\s+/);
    return {
      orderNumber: order.orderNumber,
      amount: snapshot?.amount ?? payment.amountEtb,
      amountEtb: payment.amountEtb,
      currency: snapshot?.currency ?? 'ETB',
      reference: snapshot?.reference ?? payment.gatewayReference ?? '',
      txRef: payment.txRef,
      tx_ref: payment.txRef,
      first_name: snapshot?.firstName ?? firstName ?? '',
      last_name: snapshot?.lastName ?? rest.join(' '),
      mobile: snapshot?.mobile ?? order.phone.replace(/^\+/, ''),
      payment_method: snapshot?.paymentMethod ?? payment.gatewayMethod ?? 'test',
      status: payment.status,
      paymentStatus: order.paymentStatus,
      customerName: order.customerName,
      phone: order.phone,
    };
  }

  private async applySuccess(
    paymentId: string,
    snapshot: ChapaSnapshot,
    txRef: string,
  ) {
    const settled = await this.payments.transaction(async (tx) => {
      const locked = await this.lockForSettlement(tx, paymentId);
      if (!locked) return false;
      const { order, payment } = locked;

      const amount = snapshot.amount == null ? '' : String(snapshot.amount);
      const amountEtb = chapaAmount(snapshot.amount) ?? '';
      const chapaSuccess = snapshot.status === 'success';
      const amountMatches =
        amountEtb !== '' && compareMoney(amountEtb, payment.amountEtb) === 0;
      const currencyEtb = snapshot.currency === 'ETB';
      const txRefMatches = (snapshot.tx_ref ?? txRef) === payment.txRef;
      const reference = snapshot.reference ?? null;
      const referenceUnique = reference
        ? !(await this.payments.referenceTaken(tx, reference, payment.id))
        : false;
      const allPassed =
        chapaSuccess &&
        amountMatches &&
        currencyEtb &&
        txRefMatches &&
        referenceUnique;

      await this.payments.insertChecks(tx, {
        paymentId: payment.id,
        orderId: payment.orderId,
        chapaSuccess,
        amountMatches,
        currencyEtb,
        txRefMatches,
        referenceUnique,
        allPassed,
        detail: {
          amount,
          expected: payment.amountEtb,
          currency: snapshot.currency,
          txRef: snapshot.tx_ref ?? txRef,
          reference,
        },
      });

      if (!allPassed) {
        this.logger.warn(
          `Payment ${payment.txRef} verify did not pass all checks`,
        );
        return false;
      }

      const proof = {
        gatewayReference: reference,
        gatewayMethod: snapshot.payment_method ?? null,
        mode: snapshot.mode === 'live' ? ('live' as const) : ('test' as const),
      };
      if (order.paymentStatus === 'success') {
        await this.recordDuplicate(tx, order, payment, reference);
        return false;
      }
      if (order.stage === 'cancelled') {
        await this.recordLatePayment(tx, order, payment, proof);
        return false;
      }
      await this.settle(tx, order, payment, proof);
      return true;
    });
    if (settled) this.events.emit(PAYMENT_VERIFIED, { paymentId });
  }

  /** An approved bank receipt. Safe to call twice. */
  async settleOffline(
    paymentId: string,
    input: { gatewayMethod: string; staffUserId?: string },
  ): Promise<boolean> {
    const settled = await this.payments.transaction(async (tx) => {
      const locked = await this.lockForSettlement(tx, paymentId);
      if (!locked) return false;
      const { order, payment } = locked;
      if (order.stage === 'cancelled' || order.paymentStatus === 'success') {
        return false;
      }
      await this.settle(tx, order, payment, {
        gatewayReference: payment.txRef,
        gatewayMethod: input.gatewayMethod,
        mode: null,
        staffUserId: input.staffUserId,
      });
      return true;
    });
    if (settled) this.events.emit(PAYMENT_VERIFIED, { paymentId });
    return settled;
  }

  /**
   * Cash handed over for a pay on delivery order. Runs in the caller's
   * transaction, which must already hold the order lock.
   */
  async settleCash(
    tx: Transaction,
    order: OrderRow,
    staffUserId: string,
  ): Promise<string | null> {
    const payment = await this.payments.latestPaymentTx(tx, order.id);
    if (!payment || order.paymentStatus === 'success') return null;
    await this.settle(tx, order, payment, {
      gatewayReference: payment.txRef,
      gatewayMethod: 'cod',
      mode: null,
      staffUserId,
      cash: true,
    });
    return payment.id;
  }

  /** Tells the rest of the app about a payment settled in the caller's transaction. */
  announceSettled(paymentId: string): void {
    this.events.emit(PAYMENT_VERIFIED, { paymentId });
  }

  /**
   * Locks the order first and the payment second, the same order every other
   * writer uses, so payment, expiry, confirm and cancel cannot interleave.
   * Null when there is nothing left to settle.
   */
  private async lockForSettlement(tx: Transaction, paymentId: string) {
    const orderId = await this.payments.orderIdOf(tx, paymentId);
    if (!orderId) return null;
    const order = await this.payments.lockOrder(tx, orderId);
    const payment = await this.payments.lockPayment(tx, paymentId);
    if (!order || !payment || payment.status === 'success') return null;
    return { order, payment };
  }

  private async settle(
    tx: Transaction,
    order: OrderRow,
    payment: PaymentRow,
    input: SettleInput,
  ) {
    await this.inventory.consumeForOrder(tx, order);
    await this.payments.markPaymentSuccess(tx, payment.id, input);
    if (input.staffUserId) {
      await this.payments.markVerifiedBy(tx, payment.id, input.staffUserId);
    }
    await this.payments.markOrderPaid(tx, order.id, payment.method);
    if (order.discountId && compareMoney(order.discountEtb, '0.00') > 0) {
      await this.payments.redeemDiscount(tx, {
        discountId: order.discountId,
        orderId: order.id,
        customerId: order.customerId,
        phone: order.phone,
        amountEtb: order.discountEtb,
      });
    }
    await this.payments.insertOutbox(tx, 'payment.verified', {
      orderId: order.id,
      orderNumber: order.orderNumber,
      paymentId: payment.id,
      ...(input.cash ? { cash: true } : {}),
    });
  }

  /**
   * The money arrived after the order was cancelled, usually because its time
   * ended while the customer was still on Chapa. The stock may be sold, so the
   * order stays cancelled and the full amount goes to the refund queue.
   */
  private async recordLatePayment(
    tx: Transaction,
    order: OrderRow,
    payment: PaymentRow,
    input: SettleInput,
  ) {
    await this.payments.markPaymentSuccess(tx, payment.id, input);
    await this.payments.setOrderPaymentStatus(tx, order.id, 'success');
    await this.refunds.requestForLatePayment(tx, order, payment);
    await this.payments.insertOutbox(tx, 'payment.late', {
      orderId: order.id,
      orderNumber: order.orderNumber,
      paymentId: payment.id,
    });
  }

  /** The order was already paid by another attempt. Staff must return this one. */
  private async recordDuplicate(
    tx: Transaction,
    order: OrderRow,
    payment: PaymentRow,
    reference: string | null,
  ) {
    if (payment.failureReason === DUPLICATE_REASON) return;
    await this.payments.markDuplicate(tx, payment.id, DUPLICATE_REASON);
    await this.payments.insertPrivateNote(
      tx,
      order.id,
      `Paid twice. Refund Chapa payment ${reference ?? payment.txRef} in the Chapa dashboard.`,
    );
    await this.payments.insertOutbox(tx, 'payment.duplicate', {
      orderId: order.id,
      orderNumber: order.orderNumber,
      paymentId: payment.id,
    });
  }

  private async applyFailure(paymentId: string, reason: string) {
    await this.payments.transaction(async (tx) => {
      const locked = await this.lockForSettlement(tx, paymentId);
      if (!locked || locked.payment.status !== 'pending') return;
      const { payment } = locked;
      await this.payments.markPaymentFailed(tx, payment.id, reason);
      // An older attempt failing must not hide a newer one in progress.
      const latest = await this.payments.latestPaymentTx(tx, payment.orderId);
      if (latest?.id !== payment.id) return;
      await this.payments.markOrderPaymentFailed(tx, payment.orderId);
      await this.payments.insertOutbox(tx, 'payment.failed', {
        orderId: payment.orderId,
        paymentId: payment.id,
      });
    });
    this.events.emit(PAYMENT_FAILED, { paymentId });
  }
}

function checkoutReturnUrl(
  env: Env,
  txRef: string,
  orderNumber: string,
): string {
  const configured = env.CHAPA_RETURN_URL;
  const fallback = `${env.STOREFRONT_ORIGIN}/market/checkout`;
  const base =
    configured && new URL(configured).origin === env.STOREFRONT_ORIGIN
      ? configured
      : fallback;
  const url = new URL(base);
  url.searchParams.set('tx_ref', txRef);
  url.searchParams.set('orderNumber', orderNumber);
  return url.toString();
}

function checkoutCallbackUrl(env: Env): string {
  if (env.NODE_ENV === 'production') {
    return (
      env.CHAPA_CALLBACK_URL ??
      env.CHAPA_WEBHOOK_URL ??
      `http://127.0.0.1:${env.PORT}/webhooks/chapa`
    );
  }
  return (
    env.CHAPA_CALLBACK_URL ??
    `http://127.0.0.1:${env.PORT}/webhooks/chapa`
  );
}

function signaturesMatch(provided: string | undefined, expected: string): boolean {
  if (!provided) return false;
  const left = provided.replace(/^sha256=/i, '').trim().toLowerCase();
  const right = expected.toLowerCase();
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}
