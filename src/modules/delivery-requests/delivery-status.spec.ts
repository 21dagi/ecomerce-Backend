import { describe, expect, it } from 'vitest';
import { deliveryStatus } from './delivery-status.js';
import { whyUnavailable } from './driver-availability.js';
import { addDays, addisTime, isoWeekday, shortDay } from './request-dates.js';

const now = new Date('2026-12-28T09:00:00Z');
const later = new Date('2026-12-28T10:00:00Z');

function status(
  latest: Partial<
    NonNullable<Parameters<typeof deliveryStatus>[0]['latest']>
  > | null,
  order: { stage?: string; fulfillmentType?: string } = {},
) {
  const result = deliveryStatus({
    stage: 'packed',
    fulfillmentType: 'Delivery',
    ...order,
    now,
    latest: latest && {
      status: 'waiting',
      expiresAt: later,
      isCurrent: true,
      smsFailed: false,
      ...latest,
    },
  });
  return result && [result.status, result.problem];
}

describe('deliveryStatus', () => {
  it('follows a packed order until a driver has it', () => {
    expect(status(null)).toEqual(['needs_driver', null]);
    expect(status({})).toEqual(['waiting', null]);
    expect(status({ status: 'accepted' })).toEqual(['driver_confirmed', null]);
    expect(status(null, { stage: 'dispatched' })).toEqual(['on_the_way', null]);
    expect(status(null, { stage: 'delivered' })).toEqual(['delivered', null]);
  });

  it('reports why another driver is needed', () => {
    for (const refused of ['declined', 'withdrawn', 'expired'] as const) {
      expect(status({ status: refused, isCurrent: false })).toEqual([
        'driver_problem',
        refused,
      ]);
    }
    expect(status({ smsFailed: true })).toEqual([
      'driver_problem',
      'sms_failed',
    ]);
  });

  it('expires by the clock, before the worker has ended the request', () => {
    expect(status({ expiresAt: now })).toEqual(['driver_problem', 'expired']);
  });

  it('starts over after a cancelled request or a failed delivery', () => {
    expect(status({ status: 'cancelled', isCurrent: false })).toEqual([
      'needs_driver',
      null,
    ]);
    expect(status({ status: 'accepted', isCurrent: false })).toEqual([
      'needs_driver',
      null,
    ]);
  });

  it('skips pickup orders and orders that are not packed', () => {
    expect(status(null, { fulfillmentType: 'In-store pickup' })).toBeNull();
    expect(status(null, { stage: 'confirmed' })).toBeNull();
  });
});

describe('whyUnavailable', () => {
  const driver = {
    status: 'approved',
    active: true,
    companyActive: true,
    hasVehicle: true,
    availableDays: [1, 2],
    awayUntil: null,
  };
  // 2026-12-28 is a Monday.
  const why = (extra: object = {}, day = '2026-12-28') =>
    whyUnavailable({ ...driver, ...extra }, day);

  it('checks the delivery day, not today', () => {
    expect(why()).toBeNull();
    expect(why({}, '2026-12-30')).toBe('Not available on Wednesday');
  });

  it('counts the last day away as away', () => {
    const awayUntil = '2026-12-28';
    expect(why({ awayUntil })).toBe('Away until Mon 28 Dec');
    expect(why({ awayUntil }, '2026-12-29')).toBeNull();
  });

  it('refuses drivers who cannot work at all', () => {
    expect(why({ active: false })).toBe('Inactive');
    expect(why({ companyActive: false })).toBe('Their company is inactive');
    expect(why({ hasVehicle: false })).toBe('Details missing');
    expect(why({ availableDays: [] })).toBe('Details missing');
    expect(why({ status: 'pending' })).toBe('Not approved yet');
  });
});

describe('request dates', () => {
  it('writes days and times for an SMS in Addis Ababa', () => {
    expect(shortDay('2027-01-03')).toBe('Sun 3 Jan');
    expect(isoWeekday('2027-01-03')).toBe(7);
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    // A plain space: U+202F would turn the whole SMS into Unicode.
    expect(addisTime(new Date('2026-12-28T12:45:00Z'))).toBe('3:45 PM');
  });
});
