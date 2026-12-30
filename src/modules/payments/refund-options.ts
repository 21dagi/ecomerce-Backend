import { fromCents, toCents } from '../../common/money/etb.js';

const DAY = 24 * 60 * 60_000;
/** The first request, and once more after a rejection. */
const MAX_REJECTIONS = 1;

type RefundState = 'requested' | 'accepted' | 'refunded' | 'rejected';

export interface RefundOptionsInput {
  order: {
    stage: string;
    paymentStatus: string;
    deliveredAt: Date | null;
  };
  items: { id: string; quantity: number; refundDays: number | null }[];
  refunds: { id: string; status: RefundState; amountEtb: string }[];
  refundItems: { refundId: string; orderItemId: string; quantity: number }[];
  paidEtb: string | null;
}

export interface ItemRefundOption {
  /** Units that can still be sent back. */
  quantity: number;
  until: Date;
}

export const isOpenRefund = (status: RefundState) =>
  status === 'requested' || status === 'accepted';

/** What was paid and is not refunded or about to be. */
export function refundableEtb(
  paidEtb: string,
  refunds: { status: RefundState; amountEtb: string }[],
): string {
  const taken = refunds
    .filter((refund) => refund.status !== 'rejected')
    .reduce((sum, refund) => sum + toCents(refund.amountEtb), 0);
  return fromCents(Math.max(0, toCents(paidEtb) - taken));
}

/** The items a buyer can ask a refund for now, by order item. */
export function refundOptions(
  input: RefundOptionsInput,
  now = new Date(),
): Map<string, ItemRefundOption> {
  const options = new Map<string, ItemRefundOption>();
  const { order, refunds } = input;
  if (
    order.stage !== 'delivered' ||
    order.paymentStatus !== 'success' ||
    !order.deliveredAt ||
    !input.paidEtb ||
    refunds.some((refund) => isOpenRefund(refund.status)) ||
    toCents(refundableEtb(input.paidEtb, refunds)) === 0
  ) {
    return options;
  }
  const rejected = new Set(
    refunds.filter((row) => row.status === 'rejected').map((row) => row.id),
  );
  for (const item of input.items) {
    if (item.refundDays === null) continue;
    const until = new Date(order.deliveredAt.getTime() + item.refundDays * DAY);
    if (until <= now) continue;
    const asked = input.refundItems.filter(
      (row) => row.orderItemId === item.id,
    );
    if (
      asked.filter((row) => rejected.has(row.refundId)).length > MAX_REJECTIONS
    ) {
      continue;
    }
    const taken = asked
      .filter((row) => !rejected.has(row.refundId))
      .reduce((sum, row) => sum + row.quantity, 0);
    const quantity = item.quantity - taken;
    if (quantity > 0) options.set(item.id, { quantity, until });
  }
  return options;
}

/** The price paid for these units: without their share of the discount. */
export function itemRefundEtb(input: {
  unitPriceEtb: string;
  quantity: number;
  subtotalEtb: string;
  discountEtb: string;
}): string {
  // BigInt: the product of two amounts in cents does not fit in a number.
  const gross = BigInt(toCents(input.unitPriceEtb)) * BigInt(input.quantity);
  const subtotal = BigInt(toCents(input.subtotalEtb));
  if (subtotal === 0n) return '0.00';
  const paid = gross * (subtotal - BigInt(toCents(input.discountEtb)));
  return fromCents(Number((paid * 2n + subtotal) / (subtotal * 2n)));
}
