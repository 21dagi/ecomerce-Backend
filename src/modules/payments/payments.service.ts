import { createHmac, createHash, timingSafeEqual } from 'node:crypto';
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import { compareMoney } from '../../common/money/etb.js';
import { chapaAmount } from './chapa-amount.js';
import { ENV } from '../../config/env.js';
import type { Env } from '../../config/env.schema.js';
import { CartService } from '../cart/cart.service.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { ChapaClient } from './chapa.client.js';
import type { ChapaSnapshot } from './chapa.types.js';
import { isChapaGatewayMethod } from './gateway-method.js';
import { PaymentsRepository } from './payments.repository.js';

export const PAYMENT_VERIFIED = 'payment.verified';
export const PAYMENT_FAILED = 'payment.failed';

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly chapa: ChapaClient,
    private readonly payments: PaymentsRepository,
    private readonly inventory: InventoryService,
    private readonly events: EventEmitter2,
    private readonly carts: CartService,
  ) {}

  async markAwaiting(paymentId: string, orderId: string) {
    await this.payments.markAwaitingVerification(paymentId, orderId);
  }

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
    if (isChapaGatewayMethod(payment.method) && payment.status === 'pending') {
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
    return this.receipt(order.orderNumber);
  }

  async verifyPending(
    txRef: string,
    source: 'verify' | 'callback' | 'webhook',
  ) {
    const payment = await this.payments.findPaymentByTxRef(txRef);
    if (!payment) return null;
    if (payment.status === 'success') return payment;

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

  private async receiptPayload(orderNumber: string) {
    const order = await this.payments.findOrderByNumber(orderNumber);
    const payment = order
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
    await this.payments.transaction(async (tx) => {
      const payment = await this.payments.lockPayment(tx, paymentId);
      if (!payment) return;
      if (payment.status === 'success') return;

      const order = await this.payments.findOrderByIdTx(tx, payment.orderId);
      if (!order) return;
      if (order.stage === 'cancelled') return;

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
        return;
      }

      const reservations = await this.payments.listReservations(
        tx,
        payment.orderId,
      );
      for (const reservation of reservations) {
        if (reservation.status === 'consumed') continue;
        if (reservation.status === 'held') {
          await this.inventory.consumeReservation(
            tx,
            reservation,
            order.orderNumber,
            order.id,
          );
          await this.payments.markStockTaken(
            tx,
            reservation.orderItemId,
            reservation.quantity,
          );
        }
      }

      await this.payments.markPaymentSuccess(tx, payment.id, {
        gatewayReference: reference,
        gatewayMethod: snapshot.payment_method ?? null,
        mode: snapshot.mode === 'live' ? 'live' : 'test',
      });
      await this.payments.markOrderPaid(tx, order.id);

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
      });
    });
    const paid = await this.payments.findPaymentById(paymentId);
    if (paid?.status === 'success') {
      const order = await this.payments.findOrderById(paid.orderId);
      if (order?.customerId) await this.carts.clearCustomer(order.customerId);
    }
    this.events.emit(PAYMENT_VERIFIED, { paymentId });
  }

  /** COD at checkout, or an approved bank receipt: consume reservations once. */
  async settleOffline(
    paymentId: string,
    input: { gatewayMethod: string; staffUserId?: string },
  ) {
    await this.payments.transaction(async (tx) => {
      const payment = await this.payments.lockPayment(tx, paymentId);
      if (!payment || payment.status === 'success') return;
      const order = await this.payments.findOrderByIdTx(tx, payment.orderId);
      if (!order || order.stage === 'cancelled') return;

      const reservations = await this.payments.listReservations(
        tx,
        payment.orderId,
      );
      for (const reservation of reservations) {
        if (reservation.status === 'consumed') continue;
        if (reservation.status === 'held') {
          await this.inventory.consumeReservation(
            tx,
            reservation,
            order.orderNumber,
            order.id,
          );
          await this.payments.markStockTaken(
            tx,
            reservation.orderItemId,
            reservation.quantity,
          );
        }
      }

      await this.payments.markPaymentSuccess(tx, payment.id, {
        gatewayReference: payment.txRef,
        gatewayMethod: input.gatewayMethod,
        mode: null,
      });
      if (input.staffUserId) {
        await this.payments.markVerifiedBy(tx, payment.id, input.staffUserId);
      }
      await this.payments.markOrderPaid(tx, order.id);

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
      });
    });
    this.events.emit(PAYMENT_VERIFIED, { paymentId });
  }

  private async applyFailure(paymentId: string, reason: string) {
    await this.payments.transaction(async (tx) => {
      const payment = await this.payments.lockPayment(tx, paymentId);
      if (!payment || payment.status !== 'pending') return;
      await this.payments.markPaymentFailed(tx, payment.id, reason);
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
