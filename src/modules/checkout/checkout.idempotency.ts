import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { REDIS } from '../../redis/redis.tokens.js';
import type { CheckoutResult } from './checkout.types.js';

const TTL_SECONDS = 24 * 60 * 60;

@Injectable()
export class CheckoutIdempotency {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  resultKey(key: string): string {
    return `checkout:idempotency:${key}`;
  }

  lockKey(key: string): string {
    return `checkout:lock:${key}`;
  }

  async get(key: string): Promise<CheckoutResult | null> {
    const raw = await this.redis.get(this.resultKey(key));
    return raw ? (JSON.parse(raw) as CheckoutResult) : null;
  }

  async save(key: string, result: CheckoutResult): Promise<void> {
    await this.redis.set(
      this.resultKey(key),
      JSON.stringify(result),
      'EX',
      TTL_SECONDS,
    );
  }

  async acquire(key: string): Promise<boolean> {
    const ok = await this.redis.set(this.lockKey(key), '1', 'EX', 30, 'NX');
    return ok === 'OK';
  }

  async release(key: string): Promise<void> {
    await this.redis.del(this.lockKey(key));
  }
}
