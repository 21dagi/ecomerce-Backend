import { describe, expect, it } from 'vitest';
import {
  type HeldLine,
  holdDeadline,
  inLockOrder,
  isExpired,
  planHold,
  secondsLeft,
} from './stock-hold.rules.js';

const now = new Date('2026-12-28T10:00:00Z');
const later = new Date('2026-12-28T16:00:00Z');

const want = (productId: string, quantity: number, variantId?: string) => ({
  productId,
  variantId: variantId ?? null,
  quantity,
});
const held = (
  productId: string,
  quantity: number,
  variantId?: string,
): HeldLine => ({
  ...want(productId, quantity, variantId),
  id: `${productId}-hold`,
  expiresAt: later,
});

describe('planHold', () => {
  it('takes everything when nothing is held', () => {
    const plan = planHold([want('a', 2)], []);
    expect(plan.take).toMatchObject([{ held: null, quantity: 2 }]);
    expect(plan.giveBack).toEqual([]);
  });

  it('changes nothing when the hold already fits', () => {
    expect(planHold([want('a', 2)], [held('a', 2)])).toEqual({
      take: [],
      giveBack: [],
    });
  });

  it('takes or gives back only the difference', () => {
    const plan = planHold(
      [want('a', 3), want('b', 1)],
      [held('a', 1), held('b', 4), held('c', 2)],
    );
    expect(plan.take).toMatchObject([
      { line: { productId: 'a' }, quantity: 2 },
    ]);
    expect(plan.giveBack).toMatchObject([
      { held: { productId: 'b' }, quantity: 3 },
      { held: { productId: 'c' }, quantity: 2 },
    ]);
  });

  it('keeps two variants of one product apart', () => {
    const plan = planHold([want('a', 1, 'red')], [held('a', 1, 'blue')]);
    expect(plan.take).toHaveLength(1);
    expect(plan.giveBack).toHaveLength(1);
  });
});

describe('inLockOrder', () => {
  it('gives every buyer the same order', () => {
    const lines = [want('b', 1), want('a', 1, 'z'), want('a', 1, 'c')];
    const order = inLockOrder(lines);
    expect(order).toEqual(inLockOrder([...lines].reverse()));
    expect(order.map((line) => line.variantId)).toEqual(['c', 'z', null]);
  });
});

describe('holdDeadline', () => {
  it('starts the clock for a new hold', () => {
    expect(holdDeadline([], 360, now)).toEqual(later);
  });

  it('keeps a running clock, whatever the setting says now', () => {
    const soon = new Date('2026-12-28T10:05:00Z');
    expect(holdDeadline([{ expiresAt: soon }], 360, now)).toEqual(soon);
  });

  it('starts again after the time is over', () => {
    expect(holdDeadline([{ expiresAt: now }], 360, now)).toEqual(later);
  });
});

describe('expiry', () => {
  it('ends exactly at the deadline', () => {
    expect(isExpired({ expiresAt: later }, now)).toBe(false);
    expect(isExpired({ expiresAt: later }, later)).toBe(true);
    expect(isExpired({ expiresAt: null }, later)).toBe(false);
  });

  it('never counts below zero', () => {
    expect(secondsLeft(later, now)).toBe(21_600);
    expect(secondsLeft(now, later)).toBe(0);
  });
});
