import { hmacSha256, sha256Hex } from '../../common/crypto/tokens.js';
import { addisToday } from '../../common/time/addis-today.js';
import type { Env } from '../../config/env.schema.js';
import { addDays } from './request-dates.js';

/** 132 bits: impossible to guess, and short enough for one SMS. */
const CODE_LENGTH = 22;

/** A driver who runs late still needs the addresses. After this nobody does. */
export const LINK_DAYS_AFTER_DELIVERY = 3;

function codeWith(secret: string, requestId: string): string {
  return hmacSha256(secret, `delivery-request:${requestId}`).slice(
    0,
    CODE_LENGTH,
  );
}

/** The code of a new request. Only its hash is stored. */
export function newLinkCode(env: Env, requestId: string): string {
  return codeWith(env.SESSION_SECRETS[0], requestId);
}

/**
 * Works the code out again for a resend or "Copy link". Null when the secret
 * it was made with is no longer configured, or the link is dead.
 */
export function linkCode(
  env: Env,
  request: { id: string; tokenHash: string | null },
): string | null {
  if (!request.tokenHash) return null;
  for (const secret of env.SESSION_SECRETS) {
    const code = codeWith(secret, request.id);
    if (sha256Hex(code) === request.tokenHash) return code;
  }
  return null;
}

/** An accepted link shows customers, so it ends even when an order never does. */
export function linkOutlived(request: {
  status: string;
  deliveryDate: string;
}): boolean {
  return (
    request.status === 'accepted' &&
    addDays(request.deliveryDate, LINK_DAYS_AFTER_DELIVERY) < addisToday()
  );
}

/** Kept short: it is part of an SMS. */
export function driverLink(env: Env, code: string): string {
  return `${env.DRIVER_LINK_URL}/d/${code}`;
}
