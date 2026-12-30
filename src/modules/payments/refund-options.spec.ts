import { describe, expect, it } from 'vitest';
import {
  itemRefundEtb,
  refundableEtb,
  refundOptions,
  type RefundOptionsInput,
} from './refund-options.js';

const DAY = 24 * 60 * 60_000;
const deliveredAt = new Date('2027-01-01T10:00:00Z');
const after = (days: number) => new Date(deliveredAt.getTime() + days * DAY);

const input = (over: Partial<RefundOptionsInput> = {}): RefundOptionsInput => ({
  order: { stage: 'delivered', paymentStatus: 'success', deliveredAt },
  items: [
    { id: 'a', quantity: 3, refundDays: 7 },
    { id: 'b', quantity: 1, refundDays: null },
  ],
  refunds: [],
  refundItems: [],
  paidEtb: '1000.00',
  ...over,
});

describe('refundOptions', () => {
  it('allows only refundable items, until the days are over', () => {
    expect(refundOptions(input(), after(6.9))).toEqual(
      new Map([['a', { quantity: 3, until: after(7) }]]),
    );
    expect(refundOptions(input(), after(7)).size).toBe(0);
  });

  it('needs a delivered and paid order', () => {
    for (const order of [
      { stage: 'dispatched', paymentStatus: 'success', deliveredAt: null },
      { stage: 'delivered', paymentStatus: 'pending', deliveredAt },
    ]) {
      expect(refundOptions(input({ order }), after(1)).size).toBe(0);
    }
  });

  it('waits for an open refund, then allows the other units', () => {
    const asked = (status: 'requested' | 'accepted' | 'refunded') =>
      refundOptions(
        input({
          refunds: [{ id: 'r', status, amountEtb: '300.00' }],
          refundItems: [{ refundId: 'r', orderItemId: 'a', quantity: 1 }],
        }),
        after(1),
      ).get('a')?.quantity;
    expect(asked('requested')).toBeUndefined();
    expect(asked('accepted')).toBeUndefined();
    expect(asked('refunded')).toBe(2);
  });

  it('allows one more request after a rejection', () => {
    const rejected = (...ids: string[]) =>
      refundOptions(
        input({
          refunds: ids.map((id) => ({
            id,
            status: 'rejected',
            amountEtb: '300.00',
          })),
          refundItems: ids.map((refundId) => ({
            refundId,
            orderItemId: 'a',
            quantity: 1,
          })),
        }),
        after(1),
      ).get('a')?.quantity;
    expect(rejected('r1')).toBe(3);
    expect(rejected('r1', 'r2')).toBeUndefined();
  });

  it('stops when all the money went back', () => {
    const refunds = [
      { id: 'r', status: 'refunded' as const, amountEtb: '1000.00' },
    ];
    expect(refundOptions(input({ refunds }), after(1)).size).toBe(0);
    expect(refundableEtb('1000.00', refunds)).toBe('0.00');
  });
});

describe('itemRefundEtb', () => {
  it('takes off the share of the discount', () => {
    const of = (quantity: number, discountEtb: string) =>
      itemRefundEtb({
        unitPriceEtb: '1000.00',
        quantity,
        subtotalEtb: '4000.00',
        discountEtb,
      });
    expect(of(2, '0.00')).toBe('2000.00');
    expect(of(1, '400.00')).toBe('900.00');
    expect(of(1, '100.01')).toBe('975.00');
  });

  it('stays exact for large amounts', () => {
    expect(
      itemRefundEtb({
        unitPriceEtb: '9999999.99',
        quantity: 9,
        subtotalEtb: '89999999.91',
        discountEtb: '0.01',
      }),
    ).toBe('89999999.90');
  });
});
