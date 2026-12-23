import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { setTimeout as sleep } from 'node:timers/promises';
import { sha256Hex } from '../../../common/crypto/tokens.js';
import { AppError } from '../../../common/errors/app-error.js';
import { describeError } from '../../../common/errors/describe-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import { REDIS } from '../../../redis/redis.tokens.js';
import type { UserKind } from '../session/session.types.js';

const WINDOW_SECONDS = 60 * 60;
/** Failed attempts per email per hour. Staff accounts are worth more to attackers. */
const MAX_FAILURES: Readonly<Record<UserKind, number>> = {
  customer: 10,
  staff: 5,
};
const DELAY_AFTER_FAILURES = 3;
const BASE_DELAY_MS = 250;
const MAX_DELAY_MS = 2_000;

/**
 * Per-account brute-force protection, on top of the per-IP route throttle.
 * Counts failures per `sha256(email)` (the address itself is never a Redis
 * key) and slows down repeated failures. Fails open if Redis is down: the
 * route throttle and Argon2's cost still apply.
 */
@Injectable()
export class LoginThrottle {
  private readonly logger = new Logger(LoginThrottle.name);

  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  /** True while the account has too many recent failures. Reply with `tooManyAttempts()`. */
  async isLocked(kind: UserKind, email: string): Promise<boolean> {
    return (await this.failures(kind, email)) >= MAX_FAILURES[kind];
  }

  /** Records a failure, then waits `min(250ms · 2^(n-3), 2s)` once past three. */
  async recordFailure(kind: UserKind, email: string): Promise<void> {
    let failures = 0;
    try {
      const key = this.key(kind, email);
      const [[, count]] = (await this.redis
        .multi()
        .incr(key)
        .expire(key, WINDOW_SECONDS, 'NX')
        .exec()) as [[null, number], [null, number]];
      failures = count;
    } catch (error) {
      this.logger.warn(`Login throttle write failed: ${describeError(error)}`);
    }
    if (failures > DELAY_AFTER_FAILURES) {
      await sleep(
        Math.min(
          BASE_DELAY_MS * 2 ** (failures - DELAY_AFTER_FAILURES),
          MAX_DELAY_MS,
        ),
      );
    }
  }

  async reset(kind: UserKind, email: string): Promise<void> {
    try {
      await this.redis.del(this.key(kind, email));
    } catch (error) {
      this.logger.warn(`Login throttle reset failed: ${describeError(error)}`);
    }
  }

  private async failures(kind: UserKind, email: string): Promise<number> {
    try {
      return Number((await this.redis.get(this.key(kind, email))) ?? 0);
    } catch (error) {
      this.logger.warn(`Login throttle read failed: ${describeError(error)}`);
      return 0;
    }
  }

  private key(kind: UserKind, email: string): string {
    return `login:fail:${kind}:${sha256Hex(email)}`;
  }
}

/** `429 RATE_LIMITED` for a locked account. Same message whether or not the account exists. */
export function tooManyAttempts(): AppError {
  return new AppError(
    ErrorCode.RATE_LIMITED,
    HttpStatus.TOO_MANY_REQUESTS,
    'Too many sign-in attempts. Try again later.',
  );
}
