import type { SmsRow } from './delivery-requests.repository.js';
import type {
  RequestOrderRow,
  RequestRow,
} from './delivery-requests.repository.js';
import {
  deliveryStatus,
  effectiveStatus,
  secondsToAnswer,
} from './delivery-status.js';

/** `queued` until the worker has handed the text to the provider. */
export function smsState(row: SmsRow | undefined) {
  return {
    status: row?.providerStatus ?? 'queued',
    error: row?.error ?? null,
    at: row?.createdAt.toISOString() ?? null,
  };
}

/** The driver part of an order in the admin. */
export function mapOrderDelivery(input: {
  order: { stage: string; fulfillmentType: string };
  /** Every request of the order, the newest first. */
  requests: { link: RequestOrderRow; request: RequestRow }[];
  sms: Map<string, SmsRow>;
  /** When the address or phone last changed. */
  editedAt: Date | null;
}) {
  const [latest] = input.requests;
  const sms = latest && smsState(input.sms.get(latest.request.id));
  const state = deliveryStatus({
    stage: input.order.stage,
    fulfillmentType: input.order.fulfillmentType,
    latest: latest
      ? {
          status: latest.request.status,
          expiresAt: latest.request.expiresAt,
          isCurrent: latest.link.isCurrent,
          smsFailed: sms?.status === 'failed',
        }
      : null,
  });
  if (!state) return null;
  const request = latest?.request;
  return {
    ...state,
    /** Drivers asked so far, this one included. */
    attempts: input.requests.length,
    request: request
      ? {
          id: request.id,
          status: effectiveStatus(request),
          /** False once this driver no longer has the order. */
          isCurrent: latest.link.isCurrent,
          driverId: request.driverId,
          driverName: request.driverName,
          driverPhone: request.driverPhone,
          companyName: request.companyName,
          deliveryDate: request.deliveryDate,
          expiresAt: request.expiresAt.toISOString(),
          secondsLeft: secondsToAnswer(request),
          reason: request.reason,
          smsStatus: sms!.status,
        }
      : null,
    /** The driver knows the old address. Their link shows the new one, but call. */
    editedAfterConfirm: Boolean(
      latest?.link.isCurrent &&
      request?.status === 'accepted' &&
      request.respondedAt &&
      input.editedAt &&
      input.editedAt > request.respondedAt,
    ),
  };
}
