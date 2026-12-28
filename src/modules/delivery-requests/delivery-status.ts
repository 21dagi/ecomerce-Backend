import type { deliveryRequests } from '../../database/schema/index.js';

export type RequestStatus = (typeof deliveryRequests.$inferSelect)['status'];

export type DeliveryStatus =
  | 'needs_driver'
  | 'waiting'
  | 'driver_problem'
  | 'driver_confirmed'
  | 'on_the_way'
  | 'delivered';

export type DriverProblem = 'declined' | 'expired' | 'withdrawn' | 'sms_failed';

/** The link stops working on time, even while the worker that ends it is down. */
export function effectiveStatus(
  request: { status: RequestStatus; expiresAt: Date },
  now = new Date(),
): RequestStatus {
  return request.status === 'waiting' && request.expiresAt <= now
    ? 'expired'
    : request.status;
}

/** Counted by the server, so a wrong clock on the screen does not matter. */
export function secondsToAnswer(
  request: { status: RequestStatus; expiresAt: Date },
  now = new Date(),
): number | null {
  if (effectiveStatus(request, now) !== 'waiting') return null;
  return Math.ceil((request.expiresAt.getTime() - now.getTime()) / 1000);
}

/**
 * Where the delivery of an order stands. The order itself stays `packed`
 * until a driver has the package. Null: pickup, or not packed yet.
 */
export function deliveryStatus(input: {
  stage: string;
  fulfillmentType: string;
  /** The newest request for this order. */
  latest: {
    status: RequestStatus;
    expiresAt: Date;
    isCurrent: boolean;
    smsFailed: boolean;
  } | null;
  now?: Date;
}): { status: DeliveryStatus; problem: DriverProblem | null } | null {
  if (input.fulfillmentType !== 'Delivery') return null;
  if (input.stage === 'dispatched') return is('on_the_way');
  if (input.stage === 'delivered') return is('delivered');
  if (input.stage !== 'packed') return null;
  const { latest } = input;
  if (!latest) return is('needs_driver');
  const status = effectiveStatus(latest, input.now);
  if (status === 'declined' || status === 'expired' || status === 'withdrawn') {
    return is('driver_problem', status);
  }
  // Cancelled by staff, or back in the shop after a failed delivery.
  if (!latest.isCurrent) return is('needs_driver');
  if (status === 'accepted') return is('driver_confirmed');
  return latest.smsFailed ? is('driver_problem', 'sms_failed') : is('waiting');
}

function is(status: DeliveryStatus, problem: DriverProblem | null = null) {
  return { status, problem };
}
