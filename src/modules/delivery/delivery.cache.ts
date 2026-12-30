import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { describeError } from '../../common/errors/describe-error.js';
import { REDIS } from '../../redis/redis.tokens.js';

const ZONES_KEY = 'collection-points:active';
const ZONES_TTL_SECONDS = 45;

@Injectable()
export class DeliveryCache {
  private readonly logger = new Logger(DeliveryCache.name);

  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async getActive<T>(): Promise<T | null> {
    try {
      const raw = await this.redis.get(ZONES_KEY);
      return raw ? (JSON.parse(raw) as T) : null;
    } catch (error) {
      this.logger.warn(`Zone cache read failed: ${describeError(error)}`);
      return null;
    }
  }

  async setActive(value: unknown): Promise<void> {
    try {
      await this.redis.set(
        ZONES_KEY,
        JSON.stringify(value),
        'EX',
        ZONES_TTL_SECONDS,
      );
    } catch (error) {
      this.logger.warn(`Zone cache write failed: ${describeError(error)}`);
    }
  }

  async invalidate(): Promise<void> {
    try {
      await this.redis.del(ZONES_KEY);
    } catch (error) {
      this.logger.warn(`Zone cache delete failed: ${describeError(error)}`);
    }
  }
}
