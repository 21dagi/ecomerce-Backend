import { moneyNumber, toMoney } from '../../common/money/etb.js';
import {
  confirmDeadline,
  paymentDeadline,
  paymentSessionState,
} from '../payments/payment-session.js';
import {
  isOpenRefund,
  type ItemRefundOption,
} from '../payments/refund-options.js';
import type { mapOrderDelivery } from '../delivery-requests/request.mapper.js';
import type {
  chapaTransactions,
  orderEvents,
  orderItems,
  orders,
  payments,
  refunds,
  shipments,
} from '../../database/schema/index.js';

type OrderRow = typeof orders.$inferSelect;
type ItemRow = typeof orderItems.$inferSelect;
type EventRow = typeof orderEvents.$inferSelect;
type PaymentRow = typeof payments.$inferSelect;
type SnapshotRow = typeof chapaTransactions.$inferSelect;
type ShipmentRow = typeof shipments.$inferSelect;
type RefundRow = typeof refunds.$inferSelect;

export type MappedOrder = ReturnType<typeof mapOrder>;

export function mapOrder(input: {
  order: OrderRow;
  items: ItemRow[];
  events: EventRow[];
  payment: PaymentRow | null;
  snapshot: SnapshotRow | null;
  shipment: ShipmentRow | null;
  /** Newest first. */
  refunds: RefundRow[];
  /** What the owner can ask a refund for, by order item. Empty for others. */
  refundable: Map<string, ItemRefundOption>;
  images: Map<string, string>;
  /** Finding a driver. Null for customers and pickup orders. */
  delivery: ReturnType<typeof mapOrderDelivery>;
  /** Products the customer can still review. Empty for staff. */
  unreviewed: Set<string>;
  includePrivate: boolean;
}) {
  const { order, payment, snapshot } = input;
  const refund = latestRefund(input.refunds);
  const [first = '', ...rest] = order.customerName.trim().split(/\s+/);
  const paymentStatus = payment?.status ?? order.paymentStatus;
  const chapaStatus =
    snapshot?.status ??
    (paymentStatus === 'success'
      ? 'success'
      : paymentStatus === 'failed'
        ? 'failed/cancelled'
        : paymentStatus === 'refunded'
          ? 'refunded'
          : paymentStatus === 'reversed'
            ? 'reversed'
            : 'pending');

  return {
    id: order.id,
    orderNumber: order.orderNumber,
    createdAt: order.placedAt.toISOString(),
    customerName: order.customerName,
    phone: order.phone,
    deliveryZone: order.deliveryZoneName,
    deliveryAddress: order.deliveryAddress,
    /** Null for a collection, and for orders from before prices per km. */
    place:
      order.placeName !== null
        ? {
            name: order.placeName,
            lat: order.placeLat!,
            lng: order.placeLng!,
            km: order.deliveryKm!,
            estimated: order.deliveryKmEstimated,
            pricePerKmEtb: moneyNumber(order.pricePerKmEtb!),
          }
        : null,
    fulfillmentType: order.fulfillmentType,
    items: input.items.map((item) => ({
      id: item.id,
      productId: item.productId,
      variantId: item.variantId,
      productName: item.productName,
      variantName: item.variantName,
      sku: item.sku,
      quantity: item.quantity,
      unitPriceEtb: moneyNumber(item.unitPriceEtb),
      lineTotalEtb: moneyNumber(item.lineTotalEtb),
      stockTaken: item.stockTaken,
      image: input.images.get(item.productId) ?? '',
      canReview:
        order.stage === 'delivered' &&
        order.paymentStatus === 'success' &&
        input.unreviewed.has(item.productId),
      refund: mapOption(input.refundable.get(item.id)),
    })),
    subtotalEtb: moneyNumber(order.subtotalEtb),
    deliveryFeeEtb: moneyNumber(order.deliveryFeeEtb),
    discountEtb: moneyNumber(order.discountEtb),
    discountCode: order.discountCode,
    totalEtb: moneyNumber(order.totalEtb),
    txRef: payment?.txRef ?? '',
    payment: {
      event:
        snapshot?.event ??
        (paymentStatus === 'success' ? 'charge.success' : null),
      first_name: snapshot?.firstName ?? first,
      last_name: snapshot?.lastName ?? rest.join(' '),
      email: snapshot?.email ?? order.email,
      mobile: snapshot?.mobile ?? order.phone.replace(/^\+/, ''),
      currency: snapshot?.currency ?? payment?.currency ?? 'ETB',
      amount:
        snapshot?.amount ??
        (payment ? toMoney(payment.amountEtb) : toMoney(order.totalEtb)),
      charge: snapshot?.charge ?? '0.00',
      status: chapaStatus,
      mode: snapshot?.mode ?? payment?.mode ?? 'test',
      reference: snapshot?.reference ?? payment?.gatewayReference ?? '',
      failure_reason:
        snapshot?.failureReason ?? payment?.failureReason ?? undefined,
      created_at: (
        snapshot?.chapaCreatedAt ??
        payment?.createdAt ??
        order.placedAt
      ).toISOString(),
      updated_at: (
        snapshot?.chapaUpdatedAt ??
        payment?.updatedAt ??
        order.updatedAt
      ).toISOString(),
      type: snapshot?.type ?? 'API',
      tx_ref: snapshot?.txRef ?? payment?.txRef ?? '',
      payment_method:
        snapshot?.paymentMethod ??
        payment?.gatewayMethod ??
        order.paymentMethod.toLowerCase(),
    },
    paymentStatus: order.paymentStatus,
    paymentMethod: order.paymentMethod,
    paymentTiming: order.paymentTiming,
    paymentState: paymentSessionState(order),
    ...paymentDeadline(order),
    ...confirmDeadline(order),
    cashCollectedAt: order.codCollectedAt?.toISOString() ?? null,
    cancelReason: order.cancelReason ?? '',
    paymentId: payment?.id ?? null,
    stage: order.stage,
    shipment: input.shipment
      ? {
          courierId: input.shipment.courierId ?? '',
          courierName: input.shipment.courierName,
          courierPhone: input.shipment.courierPhone,
          reference: input.shipment.reference,
          expectedOn: input.shipment.expectedOn ?? '',
        }
      : null,
    delivery: input.delivery,
    /** The open one, or the last that was paid. */
    refund: refund && mapRefund(refund),
    refunds: input.refunds.map(mapRefund),
    stockTaken: Object.fromEntries(
      input.items.map((item) => [item.productId, item.stockTaken]),
    ),
    events: input.events
      .filter((event) => input.includePrivate || !event.isPrivate)
      .map((event) => ({
        id: event.id,
        type: event.type,
        at: event.createdAt.toISOString(),
        detail: event.detail ?? '',
      })),
  };
}

export function timingLabel(timing: 'pre' | 'post'): string {
  return timing === 'post' ? 'On delivery' : 'Before delivery';
}

export function currentShipment(rows: ShipmentRow[]): ShipmentRow | null {
  return rows.find((row) => row.isCurrent) ?? null;
}

function latestRefund(rows: RefundRow[]): RefundRow | null {
  return (
    rows.find((row) => isOpenRefund(row.status)) ??
    rows.find((row) => row.status === 'refunded') ??
    null
  );
}

function mapOption(option: ItemRefundOption | undefined) {
  return option
    ? { quantity: option.quantity, until: option.until.toISOString() }
    : null;
}

/** Without the bank account: only the refund list has it. */
function mapRefund(refund: RefundRow) {
  return {
    id: refund.id,
    amountEtb: moneyNumber(refund.amountEtb),
    reason: refund.reason,
    status: refund.status,
    byCustomer: refund.customerId !== null,
    rejectionReason: refund.rejectionReason ?? '',
    chapaRefundId: refund.gatewayRefundId ?? '',
    requestedAt: refund.requestedAt.toISOString(),
  };
}
