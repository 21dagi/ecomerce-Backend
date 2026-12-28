import { randomUUID } from 'node:crypto';
import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error.js';
import { describeError } from '../../common/errors/describe-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import { toMoney } from '../../common/money/etb.js';
import type { orders } from '../../database/schema/index.js';
import { ReservationExpiryService } from '../inventory/reservation-expiry.service.js';
import type { PayBody } from './dto/pay.body.js';
import { isChapaGatewayMethod } from './gateway-method.js';
import { paymentDeadline, paymentSessionState } from './payment-session.js';
import { PaymentsRepository } from './payments.repository.js';
import { PaymentsService } from './payments.service.js';

type OrderRow = typeof orders.$inferSelect;

/** Pay for an order that was already placed, any time before its deadline. */
@Injectable()
export class PaymentSessionService {
  private readonly logger = new Logger(PaymentSessionService.name);

  constructor(
    private readonly payments: PaymentsRepository,
    private readonly settlement: PaymentsService,
    private readonly expiry: ReservationExpiryService,
  ) {}

  async listPayable(customerId: string) {
    const rows = await this.payments.listOpenSessions(customerId);
    const now = Date.now();
    return {
      items: rows
        .filter((row) => paymentSessionState(row, now) === 'payable')
        .map((row) => ({
          orderNumber: row.orderNumber,
          totalEtb: toMoney(row.totalEtb),
          ...paymentDeadline(row, now),
        })),
    };
  }

  async pay(
    customerId: string,
    orderNumber: string,
    method: PayBody['paymentMethod'],
  ) {
    const found = await this.payments.findOrderByNumber(orderNumber);
    if (!found || found.customerId !== customerId) throw notFound();
    await this.catchUp(found.id);

    const { order, payment } = await this.payments.transaction(async (tx) => {
      const order = await this.payments.lockOrder(tx, found.id);
      if (!order) throw notFound();
      assertPayable(order);

      const latest = await this.payments.latestPaymentTx(tx, order.id);
      const open = latest?.status === 'pending' ? latest : null;
      // One Chapa checkout serves every gateway method, and an attempt that
      // never reached Chapa can become anything. Both are reused, so a
      // customer who changes their mind does not leave a second live link.
      const reusable =
        open && (!open.checkoutUrl || isChapaGatewayMethod(method));
      if (open && !reusable) {
        await this.payments.markPaymentFailed(
          tx,
          open.id,
          'Customer chose another payment method',
        );
      }
      const payment = reusable
        ? await this.payments.setPaymentMethod(tx, open.id, method)
        : await this.payments.insertPayment(tx, {
            orderId: order.id,
            method,
            txRef: `gibe-${randomUUID()}`,
            amountEtb: order.totalEtb,
            mode: isChapaGatewayMethod(method) ? 'test' : null,
          });
      await this.payments.reopenOrderPayment(tx, order.id, method);
      return { order, payment };
    });

    const checkoutUrl = isChapaGatewayMethod(method)
      ? payment.checkoutUrl || (await this.openCheckout(order, payment))
      : '';
    return {
      orderNumber: order.orderNumber,
      txRef: payment.txRef,
      checkoutUrl,
      totalEtb: toMoney(order.totalEtb),
      paymentMethod: method,
      ...paymentDeadline(order),
    };
  }

  /** Frees the units of an order the customer no longer wants. Paid orders stay. */
  async cancel(customerId: string, orderNumber: string) {
    const found = await this.payments.findOrderByNumber(orderNumber);
    if (!found || found.customerId !== customerId) throw notFound();
    await this.catchUp(found.id);
    if (!(await this.expiry.cancelUnpaid(found.id))) {
      throw conflict('This order can no longer be cancelled here.');
    }
    return { cancelled: true };
  }

  /**
   * Ends every order past its deadline. Chapa is asked one last time first, so
   * a payment whose webhook was lost is kept instead of cancelled.
   */
  async expireDue(): Promise<void> {
    for (const orderId of await this.expiry.dueOrderIds()) {
      await this.expire(orderId);
    }
  }

  async expire(orderId: string): Promise<void> {
    try {
      await this.catchUp(orderId);
      await this.expiry.expireOrder(orderId);
    } catch (error) {
      // The next sweep tries again.
      this.logger.warn(
        `Could not expire order ${orderId}: ${describeError(error)}`,
      );
    }
  }

  /** The customer may have paid in another tab. Ask Chapa before charging again. */
  private async catchUp(orderId: string) {
    const latest = await this.payments.findLatestPayment(orderId);
    if (!latest?.checkoutUrl || latest.status !== 'pending') return;
    try {
      await this.settlement.verifyPending(latest.txRef, 'verify');
    } catch (error) {
      this.logger.warn(
        `Verify before retry failed for ${latest.txRef}: ${describeError(error)}`,
      );
    }
  }

  private async openCheckout(
    order: OrderRow,
    payment: { id: string; txRef: string },
  ): Promise<string> {
    const email = order.customerId
      ? await this.payments.customerEmail(order.customerId)
      : null;
    try {
      return await this.settlement.startCheckout({
        paymentId: payment.id,
        orderId: order.id,
        orderNumber: order.orderNumber,
        txRef: payment.txRef,
        amountEtb: order.totalEtb,
        name: order.customerName,
        phone: order.phone,
        email,
      });
    } catch (error) {
      // A double click loses the race for the same tx_ref: use the winner's link.
      const current = await this.payments.findPaymentById(payment.id);
      if (current?.checkoutUrl) return current.checkoutUrl;
      // Chapa refuses a tx_ref twice, so the next try needs a fresh one.
      await this.payments.transaction((tx) =>
        this.payments.markPaymentFailed(
          tx,
          payment.id,
          'Chapa checkout did not open',
        ),
      );
      throw error;
    }
  }
}

function assertPayable(order: OrderRow): void {
  switch (paymentSessionState(order)) {
    case 'payable':
      return;
    case 'paid':
      throw conflict('This order is already paid.');
    case 'checking':
      throw conflict('We are already checking your payment proof.');
    case 'on_delivery':
      throw conflict('This order is paid when you receive it.');
    case 'expired':
      throw new AppError(
        ErrorCode.PAYMENT_SESSION_EXPIRED,
        HttpStatus.CONFLICT,
        'The time to pay for this order has ended.',
      );
    case 'closed':
      throw conflict('This order can no longer be paid.');
  }
}

function conflict(message: string) {
  return new AppError(ErrorCode.CONFLICT, HttpStatus.CONFLICT, message);
}

function notFound() {
  return new AppError(
    ErrorCode.NOT_FOUND,
    HttpStatus.NOT_FOUND,
    'That order was not found.',
  );
}
