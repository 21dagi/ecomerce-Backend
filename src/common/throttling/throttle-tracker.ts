import {
  DEFAULT_IPV6_SUBNET_PREFIX,
  normalizeIp,
  type ThrottlerGetTrackerFunction,
} from '@nestjs/throttler';
import { sha256Hex } from '../crypto/tokens.js';
import { unsignValue } from '../crypto/signed-value.js';
import { readCookie, SESSION_COOKIE_NAMES } from '../http/cookies.js';

/**
 * Picks whose budget a request counts against:
 * - a signed-in session, if its cookie signature verifies. Shoppers behind one
 *   carrier IP (CGNAT) then don't share one budget.
 * - otherwise the client IP. IPv6 is grouped by /64 so one host can't rotate
 *   addresses to escape the limit.
 *
 * The signature check stops forged cookies from minting fresh budgets. Only the
 * server can sign, and minting sessions goes through throttled login routes.
 */
export function createThrottleTracker(
  sessionSecrets: readonly string[],
): ThrottlerGetTrackerFunction {
  const cookieNames = Object.values(SESSION_COOKIE_NAMES);

  return (request: Record<string, any>): string => {
    for (const name of cookieNames) {
      const signed = readCookie(
        request as { headers: { cookie?: string } },
        name,
      );
      const token = signed ? unsignValue(signed, sessionSecrets) : null;
      if (token) {
        return `session:${sha256Hex(token)}`;
      }
    }
    const ip = typeof request.ip === 'string' ? request.ip : 'unknown';
    return `ip:${normalizeIp(ip, DEFAULT_IPV6_SUBNET_PREFIX)}`;
  };
}
