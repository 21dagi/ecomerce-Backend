import { describe, expect, it } from 'vitest';
import {
  confirmDeadline,
  PAYMENT_EXPIRED_REASON,
  paymentDeadline,
  paymentSessionState,
} from './payment-session.js';

const NOW = Date.parse('2026-12-28T09:00:00Z');
const inOneHour = new Date(NOW + 3_600_000);

function order(
  over: Partial<Parameters<typeof paymentSessionState>[0]> = {},
): Parameters<typeof paymentSessionState>[0] {
  return {
    stage: 'new',
    paymentStatus: 'pending',
    paymentTiming: 'pre',
    reservationExpiresAt: inOneHour,
    ...over,
  };
}

describe('payment session', () => {
  it('stays payable until the deadline, also after a failed attempt', () => {
    expect(paymentSessionState(order(), NOW)).toBe('payable');
    expect(paymentSessionState(order({ paymentStatus: 'failed' }), NOW)).toBe(
      'payable',
    );
    expect(paymentSessionState(order(), inOneHour.getTime())).toBe('expired');
    expect(
      paymentSessionState(order({ reservationExpiresAt: null }), NOW),
    ).toBe('expired');
  });

  it('pauses while bank proof is checked, even past the deadline', () => {
    expect(
      paymentSessionState(
        order({ paymentStatus: 'awaiting_verification' }),
        inOneHour.getTime() + 1,
      ),
    ).toBe('checking');
  });

  it('never opens for paid, pay on delivery or cancelled orders', () => {
    expect(paymentSessionState(order({ paymentStatus: 'success' }), NOW)).toBe(
      'paid',
    );
    expect(paymentSessionState(order({ paymentTiming: 'post' }), NOW)).toBe(
      'on_delivery',
    );
    expect(paymentSessionState(order({ stage: 'cancelled' }), NOW)).toBe(
      'closed',
    );
  });

  it('tells an expired order from one staff cancelled', () => {
    const cancelled = { stage: 'cancelled', paymentStatus: 'failed' } as const;
    expect(
      paymentSessionState(
        order({ ...cancelled, cancelReason: PAYMENT_EXPIRED_REASON }),
        NOW,
      ),
    ).toBe('expired');
    expect(
      paymentSessionState(
        order({ ...cancelled, cancelReason: 'Customer asked' }),
        NOW,
      ),
    ).toBe('closed');
  });

  it('gives staff a deadline only for new pay on delivery orders', () => {
    const none = { confirmDueAt: null, confirmSecondsLeft: null };
    expect(confirmDeadline(order({ paymentTiming: 'post' }), NOW)).toEqual({
      confirmDueAt: inOneHour.toISOString(),
      confirmSecondsLeft: 3600,
    });
    expect(
      confirmDeadline(
        order({ paymentTiming: 'post', stage: 'confirmed' }),
        NOW,
      ),
    ).toEqual(none);
    expect(
      confirmDeadline(
        order({ paymentTiming: 'post', reservationExpiresAt: null }),
        NOW,
      ),
    ).toEqual(none);
    expect(confirmDeadline(order(), NOW)).toEqual(none);
  });

  it('counts the seconds left only while payable', () => {
    expect(paymentDeadline(order(), NOW)).toEqual({
      paymentDueAt: inOneHour.toISOString(),
      paymentSecondsLeft: 3600,
    });
    expect(paymentDeadline(order({ paymentTiming: 'post' }), NOW)).toEqual({
      paymentDueAt: null,
      paymentSecondsLeft: null,
    });
  });
});
