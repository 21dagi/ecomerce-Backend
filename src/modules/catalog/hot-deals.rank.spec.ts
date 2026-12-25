import { describe, expect, it } from 'vitest';
import { discountPercent, HOT_DEALS_WINDOW_DAYS } from './hot-deals.rank.js';

describe('hot deals rank', () => {
  it('uses a 7-day window', () => {
    expect(HOT_DEALS_WINDOW_DAYS).toBe(7);
  });

  it('computes a discount percent only when the original price is higher', () => {
    expect(discountPercent(1450, 1800)).toBe(19);
    expect(discountPercent(1450, 1450)).toBe(0);
    expect(discountPercent(1450, 0)).toBe(0);
  });
});
