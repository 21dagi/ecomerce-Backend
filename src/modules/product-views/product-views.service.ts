import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { REDIS } from '../../redis/redis.tokens.js';
import { ProductViewsRepository } from './product-views.repository.js';

const DAY = 24 * 60 * 60_000;
/** "Viewers" are the different people of this many days. */
const DAYS = 7;
const KEEP_SECONDS = ((DAYS + 1) * DAY) / 1000;
const BATCH = 500;

const viewsKey = (day: string, productId: string) =>
  `views:${day}:${productId}`;
const seenKey = (day: string) => `views:products:${day}`;

/**
 * Counts who looked at a product. Redis keeps one small counter per product and
 * day (at most 12 KB, about 1% off), and the worker saves the totals. A visit
 * never writes to the database.
 */
@Injectable()
export class ProductViewsService {
  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    private readonly views: ProductViewsRepository,
  ) {}

  /** The same visitor counts once, however often they come back. */
  async record(
    productId: string,
    visitor: string,
    now = Date.now(),
  ): Promise<void> {
    // Made-up ids must not fill Redis.
    if (!(await this.views.isActive(productId))) return;
    const day = dayOf(now);
    await this.redis
      .pipeline()
      .pfadd(viewsKey(day, productId), visitor)
      .expire(viewsKey(day, productId), KEEP_SECONDS)
      .sadd(seenKey(day), productId)
      .expire(seenKey(day), KEEP_SECONDS)
      .exec();
  }

  async saveTotals(now = Date.now()): Promise<void> {
    const days = Array.from({ length: DAYS }, (_, back) =>
      dayOf(now - back * DAY),
    );
    const productIds = await this.redis.sunion(...days.map(seenKey));
    for (let at = 0; at < productIds.length; at += BATCH) {
      const batch = productIds.slice(at, at + BATCH);
      const totals = await Promise.all(
        batch.map(async (productId) => ({
          productId,
          viewers: await this.redis.pfcount(
            ...days.map((day) => viewsKey(day, productId)),
          ),
        })),
      );
      await this.views.save(totals);
    }
    await this.views.clearOthers(productIds);
  }
}

function dayOf(time: number): string {
  return new Date(time).toISOString().slice(0, 10);
}
