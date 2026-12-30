import { describe, expect, it } from 'vitest';
import { quoteDelivery, type DeliveryPrices } from './delivery-fee.js';

const PRICES: DeliveryPrices = {
  pricePerKmEtb: '40.00',
  freeKm: 3,
  startingFeeEtb: '0.00',
  minimumFeeEtb: '0.00',
  roundToEtb: 5,
  maxKm: 30,
  codMaxKm: 15,
  sameDayMaxKm: 10,
  laterDays: 1,
  straightMarginPercent: 30,
};
const quote = (meters: number, extra: Partial<DeliveryPrices> = {}) =>
  quoteDelivery({ meters, source: 'road' }, { ...PRICES, ...extra });

describe('quoteDelivery', () => {
  it.each([
    [0, '0.00'],
    [3_000, '0.00'],
    [3_049, '0.00'], // 3.0 km on the screen
    [3_051, '5.00'], // 3.1 km: 4 birr, rounded up to 5
    [4_700, '70.00'],
    [6_600, '145.00'],
    [8_600, '225.00'],
  ])('charges %i m only beyond the free distance: %s', (meters, fee) => {
    expect(quote(meters).feeEtb).toBe(fee);
  });

  it('adds the starting fee once, and never goes under the minimum', () => {
    expect(quote(5_000, { startingFeeEtb: '50.00' }).feeEtb).toBe('130.00');
    expect(quote(2_000, { startingFeeEtb: '50.00' }).feeEtb).toBe('0.00');
    expect(quote(2_000, { minimumFeeEtb: '100.00' }).feeEtb).toBe('100.00');
    expect(quote(9_000, { minimumFeeEtb: '100.00' }).feeEtb).toBe('240.00');
  });

  it('keeps cents exact and rounds up to the chosen step', () => {
    const cents = { pricePerKmEtb: '33.33', freeKm: 0, roundToEtb: 1 };
    expect(quote(3_000, cents).feeEtb).toBe('100.00');
    expect(quote(4_700, { roundToEtb: 50 }).feeEtb).toBe('100.00');
  });

  it('includes the limits themselves', () => {
    expect(quote(10_000)).toMatchObject({ estimatedDays: 0, codAllowed: true });
    expect(quote(10_100).estimatedDays).toBe(1);
    expect(quote(15_100)).toMatchObject({
      codAllowed: false,
      deliverable: true,
    });
    expect(quote(30_000).deliverable).toBe(true);
    expect(quote(30_100).deliverable).toBe(false);
  });

  it('adds the margin to a straight line', () => {
    expect(
      quoteDelivery({ meters: 10_000, source: 'straight' }, PRICES),
    ).toMatchObject({ km: 13, estimated: true, feeEtb: '400.00' });
  });
});
