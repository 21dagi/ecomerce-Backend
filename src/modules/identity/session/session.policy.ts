import type { UserKind } from './session.types.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export interface SessionPolicy {
  /** Sliding lifetime from the last extension. */
  ttlMs: number;
  /** Hard cap from creation, or null for none. */
  absoluteTtlMs: number | null;
  /** Extend at most this often, so an active user costs few writes. */
  extendEveryMs: number;
}

/** docs/db/02-identity.md: customer 14 days sliding; staff 12 h sliding, 24 h max. */
export const SESSION_POLICIES: Readonly<Record<UserKind, SessionPolicy>> = {
  customer: { ttlMs: 14 * DAY, absoluteTtlMs: null, extendEveryMs: DAY },
  staff: {
    ttlMs: 12 * HOUR,
    absoluteTtlMs: 24 * HOUR,
    extendEveryMs: 10 * MINUTE,
  },
};

/** Expiry for a session extended at `now`, never past its absolute cap. */
export function slidingExpiry(
  policy: SessionPolicy,
  now: number,
  absoluteExpiresAt: number | null,
): number {
  const sliding = now + policy.ttlMs;
  return absoluteExpiresAt === null
    ? sliding
    : Math.min(sliding, absoluteExpiresAt);
}

/**
 * Whether a session should be extended now: the last extension is old enough
 * and the new expiry would actually be later (a capped staff session stops
 * extending once it reaches its cap).
 */
export function shouldExtend(
  policy: SessionPolicy,
  now: number,
  session: {
    lastExtendedAt: number;
    expiresAt: number;
    absoluteExpiresAt: number | null;
  },
): boolean {
  return (
    now - session.lastExtendedAt >= policy.extendEveryMs &&
    slidingExpiry(policy, now, session.absoluteExpiresAt) > session.expiresAt
  );
}
