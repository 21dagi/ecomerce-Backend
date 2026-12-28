import { describe, expect, it } from 'vitest';
import { buckets, bucketOf, reportWindow } from './report-window.js';

const NOW = new Date('2026-12-28T09:00:00Z'); // noon in Addis Ababa

describe('reportWindow', () => {
  it('compares today with the same hours of the days before', () => {
    const w = reportWindow({ from: '2026-12-22', to: '2026-12-28' }, null, NOW);
    expect(w.days).toBe(7);
    expect(w.start.toISOString()).toBe('2026-12-21T21:00:00.000Z');
    expect(w.end).toEqual(NOW);
    expect(w.previousStart.toISOString()).toBe('2026-12-14T21:00:00.000Z');
    expect(w.previousEnd.toISOString()).toBe('2026-12-21T09:00:00.000Z');
    expect(buckets(w)).toHaveLength(7);
  });

  it('ends a past period at midnight and never runs into the future', () => {
    const past = reportWindow(
      { from: '2026-11-01', to: '2026-11-30' },
      null,
      NOW,
    );
    expect(past.end.toISOString()).toBe('2026-11-30T21:00:00.000Z');
    const future = reportWindow(
      { from: '2027-01-05', to: '2027-02-01' },
      null,
      NOW,
    );
    expect([future.from, future.to]).toEqual(['2026-12-28', '2026-12-28']);
  });

  it('starts at the first order when no first day is chosen', () => {
    const w = reportWindow({}, new Date('2025-01-10T22:00:00Z'), NOW);
    expect(w.from).toBe('2025-01-11');
    expect(w.comparable).toBe(false);
    expect(w.previousStart).toEqual(w.previousEnd);
    expect(w.unit).toBe('month');
    expect(buckets(w)[0]).toBe('2025-01-01');
    expect(buckets(w)).toHaveLength(24);
  });

  it('groups by week from Monday', () => {
    expect(bucketOf('2026-12-27', 'week')).toBe('2026-12-21');
    expect(bucketOf('2026-12-28', 'week')).toBe('2026-12-28');
    const w = reportWindow({ from: '2026-10-01', to: '2026-12-28' }, null, NOW);
    expect(w.unit).toBe('week');
    expect(buckets(w).at(-1)).toBe('2026-12-28');
  });
});
