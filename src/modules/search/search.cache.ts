import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { describeError } from '../../common/errors/describe-error.js';
import { REDIS } from '../../redis/redis.tokens.js';

const SEARCH_TTL_SECONDS = 30;

/** Short-lived ranked id cache. A Redis outage falls through to Postgres. */
@Injectable()
export class SearchCache {
  private readonly logger = new Logger(SearchCache.name);

  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  getRanked<T>(hash: string): Promise<T | null> {
    return this.getJson<T>(`search:rank:${hash}`);
  }

  setRanked(hash: string, value: unknown): Promise<void> {
    return this.setJson(`search:rank:${hash}`, value);
  }

  private async getJson<T>(key: string): Promise<T | null> {
    try {
      const raw = await this.redis.get(key);
      return raw ? (JSON.parse(raw) as T) : null;
    } catch (error) {
      this.logger.warn(`Search cache read failed: ${describeError(error)}`);
      return null;
    }
  }

  private async setJson(key: string, value: unknown): Promise<void> {
    try {
      await this.redis.set(key, JSON.stringify(value), 'EX', SEARCH_TTL_SECONDS);
    } catch (error) {
      this.logger.warn(`Search cache write failed: ${describeError(error)}`);
    }
  }
}
