import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { describeError } from '../../common/errors/describe-error.js';
import { REDIS } from '../../redis/redis.tokens.js';
import type { GuestCartRecord, PricedCart } from './cart.types.js';

const GUEST_TTL_SECONDS = 14 * 24 * 60 * 60;
const CUSTOMER_PRICED_TTL_SECONDS = 5;

@Injectable()
export class CartCache {
  private readonly logger = new Logger(CartCache.name);

  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  guestKey(tokenHash: string): string {
    return `cart:guest:${tokenHash}`;
  }

  async getGuest(tokenHash: string): Promise<GuestCartRecord | null> {
    try {
      const raw = await this.redis.get(this.guestKey(tokenHash));
      return raw ? (JSON.parse(raw) as GuestCartRecord) : null;
    } catch (error) {
      this.logger.warn(`Guest cart read failed: ${describeError(error)}`);
      return null;
    }
  }

  async setGuest(tokenHash: string, record: GuestCartRecord): Promise<void> {
    await this.redis.set(
      this.guestKey(tokenHash),
      JSON.stringify(record),
      'EX',
      GUEST_TTL_SECONDS,
    );
  }

  async touchGuest(tokenHash: string): Promise<void> {
    try {
      await this.redis.expire(this.guestKey(tokenHash), GUEST_TTL_SECONDS);
    } catch (error) {
      this.logger.warn(`Guest cart touch failed: ${describeError(error)}`);
    }
  }

  async deleteGuest(tokenHash: string): Promise<void> {
    try {
      await this.redis.del(this.guestKey(tokenHash));
    } catch (error) {
      this.logger.warn(`Guest cart delete failed: ${describeError(error)}`);
    }
  }

  async getCustomerPriced(customerId: string): Promise<PricedCart | null> {
    try {
      const raw = await this.redis.get(`cart:customer:${customerId}`);
      return raw ? (JSON.parse(raw) as PricedCart) : null;
    } catch (error) {
      this.logger.warn(`Customer cart cache read failed: ${describeError(error)}`);
      return null;
    }
  }

  async setCustomerPriced(customerId: string, cart: PricedCart): Promise<void> {
    try {
      await this.redis.set(
        `cart:customer:${customerId}`,
        JSON.stringify(cart),
        'EX',
        CUSTOMER_PRICED_TTL_SECONDS,
      );
    } catch (error) {
      this.logger.warn(
        `Customer cart cache write failed: ${describeError(error)}`,
      );
    }
  }

  async invalidateCustomer(customerId: string): Promise<void> {
    try {
      await this.redis.del(`cart:customer:${customerId}`);
    } catch (error) {
      this.logger.warn(
        `Customer cart cache invalidate failed: ${describeError(error)}`,
      );
    }
  }
}
