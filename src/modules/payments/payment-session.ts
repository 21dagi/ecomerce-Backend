import type { orders } from '../../database/schema/index.js';

/** `cancel_reason` of an order that ran out of time to pay. */
export const PAYMENT_EXPIRED_REASON = 'Payment time ended';

/** `cancel_reason` of a pay on delivery order that staff did not confirm. */
export const UNCONFIRMED_REASON = 'Not confirmed in time';

/** `cancel_reason` of an unpaid order that the customer gave up. */
export const CUSTOMER_CANCELLED_REASON = 'Cancelled by customer';

/** Used until store settings exist. */
export const DEFAULT_RESERVATION_MINUTES = 360;

export function expiredReason(timing: PaymentTiming): string {
  return timing === 'post' ? UNCONFIRMED_REASON : PAYMENT_EXPIRED_REASON;
}

export type PaymentTiming = 'pre' | 'post';

type SessionOrder = Pick<
  typeof orders.$inferSelect,
  'stage' | 'paymentStatus' | 'paymentTiming' | 'reservationExpiresAt'
> &
  Partial<Pick<typeof orders.$inferSelect, 'cancelReason'>>;

/**
 * Where a customer stands with paying for an order.
 *
 * - `payable`: can pay now, until the deadline.
 * - `checking`: bank proof was sent and staff have not reviewed it. The
 *   deadline is paused, because the wait is ours and not the customer's.
 * - `on_delivery`: pays at handover.
 * - `expired`: the time ended before the customer paid, or before staff
 *   confirmed a pay on delivery order. The order is cancelled by the worker.
 * - `closed`: cancelled, or already past the point of paying online.
 */
export type PaymentSessionState =
  'paid' | 'payable' | 'checking' | 'on_delivery' | 'expired' | 'closed';

export function paymentSessionState(
  order: SessionOrder,
  now = Date.now(),
): PaymentSessionState {
  if (order.stage === 'cancelled') {
    return (order.cancelReason === PAYMENT_EXPIRED_REASON ||
      order.cancelReason === UNCONFIRMED_REASON) &&
      order.paymentStatus !== 'success'
      ? 'expired'
      : 'closed';
  }
  if (order.paymentStatus === 'success') return 'paid';
  if (order.paymentTiming === 'post') return 'on_delivery';
  if (order.stage !== 'new') return 'closed';
  if (order.paymentStatus === 'awaiting_verification') return 'checking';
  if (order.paymentStatus !== 'pending' && order.paymentStatus !== 'failed') {
    return 'closed';
  }
  const deadline = order.reservationExpiresAt?.getTime();
  return deadline !== undefined && deadline > now ? 'payable' : 'expired';
}

/**
 * Deadline fields for the storefront. Seconds left are counted here so a
 * wrong clock on the customer's phone cannot change the countdown.
 */
export function paymentDeadline(order: SessionOrder, now = Date.now()) {
  if (paymentSessionState(order, now) !== 'payable') {
    return { paymentDueAt: null, paymentSecondsLeft: null };
  }
  const due = order.reservationExpiresAt!;
  return {
    paymentDueAt: due.toISOString(),
    paymentSecondsLeft: Math.max(0, Math.ceil((due.getTime() - now) / 1000)),
  };
}

/**
 * Until when staff can confirm a pay on delivery order. Reaches zero shortly
 * before the worker cancels it. Orders placed before this rule have no limit.
 */
export function confirmDeadline(order: SessionOrder, now = Date.now()) {
  const due = order.reservationExpiresAt;
  if (
    !due ||
    order.stage !== 'new' ||
    paymentSessionState(order, now) !== 'on_delivery'
  ) {
    return { confirmDueAt: null, confirmSecondsLeft: null };
  }
  return {
    confirmDueAt: due.toISOString(),
    confirmSecondsLeft: Math.max(0, Math.ceil((due.getTime() - now) / 1000)),
  };
}
