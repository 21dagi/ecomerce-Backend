import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { describeError } from '../../common/errors/describe-error.js';
import { REDIS } from '../../redis/redis.tokens.js';

const VERSION_KEY = 'places:version';
const TTL_SECONDS = 3_600;

/**
 * Search answers. People type the same few hundred names, so most searches
 * never reach the database. Changing any place starts a new version, and the
 * old answers expire by themselves.
 */
@Injectable()
export class PlacesCache {
  private readonly logger = new Logger(PlacesCache.name);

  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async remember<T>(
    name: string,
    load: () => Promise<T>,
    /** False: answer with it, but look again next time. */
    keep: (value: T) => boolean = () => true,
  ): Promise<T> {
    let key: string | null = null;
    try {
      key = `places:search:${(await this.redis.get(VERSION_KEY)) ?? '0'}:${name}`;
      const saved = await this.redis.get(key);
      if (saved) return JSON.parse(saved) as T;
    } catch (error) {
      this.logger.warn(`Place cache read failed: ${describeError(error)}`);
    }
    const value = await load();
    if (key && keep(value)) {
      try {
        await this.redis.set(key, JSON.stringify(value), 'EX', TTL_SECONDS);
      } catch (error) {
        this.logger.warn(`Place cache write failed: ${describeError(error)}`);
      }
    }
    return value;
  }

  async invalidate(): Promise<void> {
    try {
      await this.redis.incr(VERSION_KEY);
    } catch (error) {
      this.logger.warn(`Place cache reset failed: ${describeError(error)}`);
    }
  }
}
