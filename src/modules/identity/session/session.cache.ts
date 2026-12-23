import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { describeError } from '../../../common/errors/describe-error.js';
import { REDIS } from '../../../redis/redis.tokens.js';
import type { SessionRecord } from './session.types.js';

/** Marks a token hash known to have no session, so forged-but-signed or revoked cookies skip Postgres. */
const MISSING = '-';
const MISSING_TTL_MS = 5 * 60_000;

export type CachedSession = SessionRecord | 'missing' | undefined;

/**
 * Redis copy of live sessions, keyed by token hash. Every method fails soft:
 * when Redis is down, the session service falls back to Postgres.
 */
@Injectable()
export class SessionCache {
  private readonly logger = new Logger(SessionCache.name);

  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  /** The cached session, `'missing'` for a known miss, or `undefined` when unknown. */
  async get(tokenHash: string): Promise<CachedSession> {
    try {
      const value = await this.redis.get(key(tokenHash));
      if (value === null) return undefined;
      if (value === MISSING) return 'missing';
      return JSON.parse(value) as SessionRecord;
    } catch (error) {
      this.warn('read', error);
      return undefined;
    }
  }

  async set(record: SessionRecord, now: number): Promise<void> {
    const ttl = record.expiresAt - now;
    if (ttl <= 0) return;
    try {
      await this.redis.set(
        key(record.tokenHash),
        JSON.stringify(record),
        'PX',
        ttl,
      );
    } catch (error) {
      this.warn('write', error);
    }
  }

  async markMissing(tokenHash: string): Promise<void> {
    try {
      await this.redis.set(key(tokenHash), MISSING, 'PX', MISSING_TTL_MS);
    } catch (error) {
      this.warn('write', error);
    }
  }

  async delete(tokenHashes: readonly string[]): Promise<void> {
    if (tokenHashes.length === 0) return;
    try {
      await this.redis.del(...tokenHashes.map(key));
    } catch (error) {
      this.warn('delete', error);
    }
  }

  private warn(operation: string, error: unknown): void {
    this.logger.warn(
      `Session cache ${operation} failed: ${describeError(error)}`,
    );
  }
}

function key(tokenHash: string): string {
  return `session:${tokenHash}`;
}
