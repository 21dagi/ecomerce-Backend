import { describe, expect, it } from 'vitest';
import {
  SESSION_POLICIES,
  shouldExtend,
  slidingExpiry,
} from './session.policy.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe('session.policy', () => {
  it('slides customer sessions by 14 days with no absolute cap', () => {
    const policy = SESSION_POLICIES.customer;
    const now = 1_700_000_000_000;

    expect(slidingExpiry(policy, now, null)).toBe(now + 14 * DAY);
    expect(
      shouldExtend(policy, now, {
        lastExtendedAt: now - DAY + 1,
        expiresAt: now + 13 * DAY + 1,
        absoluteExpiresAt: null,
      }),
    ).toBe(false);
    expect(
      shouldExtend(policy, now, {
        lastExtendedAt: now - DAY,
        expiresAt: now + 13 * DAY,
        absoluteExpiresAt: null,
      }),
    ).toBe(true);
  });

  it('caps staff sessions at 24h absolute expiry and throttles extensions to 10 min', () => {
    const policy = SESSION_POLICIES.staff;
    const createdAt = 1_700_000_000_000;
    const absoluteExpiresAt = createdAt + 24 * HOUR;

    // Early in the session: 12h sliding is below the 24h cap.
    const t1 = createdAt + 11 * MINUTE;
    expect(slidingExpiry(policy, t1, absoluteExpiresAt)).toBe(t1 + 12 * HOUR);
    expect(
      shouldExtend(policy, t1, {
        lastExtendedAt: createdAt,
        expiresAt: createdAt + 12 * HOUR,
        absoluteExpiresAt,
      }),
    ).toBe(true);

    // Too soon (< 10 min since last extension): do not extend.
    expect(
      shouldExtend(policy, createdAt + 9 * MINUTE, {
        lastExtendedAt: createdAt,
        expiresAt: createdAt + 12 * HOUR,
        absoluteExpiresAt,
      }),
    ).toBe(false);

    // Past 12h into the session: sliding would exceed 24h cap, so it clamps.
    const t2 = createdAt + 15 * HOUR;
    expect(slidingExpiry(policy, t2, absoluteExpiresAt)).toBe(
      absoluteExpiresAt,
    );

    // Once expiresAt has reached absoluteExpiresAt, stop extending.
    expect(
      shouldExtend(policy, createdAt + 16 * HOUR, {
        lastExtendedAt: createdAt + 15 * HOUR,
        expiresAt: absoluteExpiresAt,
        absoluteExpiresAt,
      }),
    ).toBe(false);
  });
});
