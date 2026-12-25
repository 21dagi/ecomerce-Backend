import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { describeError } from '../../common/errors/describe-error.js';
import { REDIS } from '../../redis/redis.tokens.js';

const PUBLIC_TTL_SECONDS = 45;
const PUBLIC_BRANDS_KEY = 'catalog:brands';
const PUBLIC_CATEGORIES_KEY = 'catalog:categories';
const PUBLIC_FILTERS_KEY = 'catalog:filters:v2';

/**
 * Public catalog list cache. A Redis outage must not fail a read: callers
 * fall through to Postgres.
 */
@Injectable()
export class CatalogCache {
  private readonly logger = new Logger(CatalogCache.name);

  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  getPublicBrands<T>(): Promise<T | null> {
    return this.getJson<T>(PUBLIC_BRANDS_KEY);
  }

  setPublicBrands(value: unknown): Promise<void> {
    return this.setJson(PUBLIC_BRANDS_KEY, value);
  }

  getPublicCategories<T>(): Promise<T | null> {
    return this.getJson<T>(PUBLIC_CATEGORIES_KEY);
  }

  setPublicCategories(value: unknown): Promise<void> {
    return this.setJson(PUBLIC_CATEGORIES_KEY, value);
  }

  getPublicList<T>(hash: string): Promise<T | null> {
    return this.getJson<T>(`catalog:list:${hash}`);
  }

  setPublicList(hash: string, value: unknown): Promise<void> {
    return this.setJson(`catalog:list:${hash}`, value);
  }

  getPublicProduct<T>(slug: string, locale = 'en'): Promise<T | null> {
    return this.getJson<T>(`catalog:product:${slug}:${locale}`);
  }

  setPublicProduct(slug: string, value: unknown, locale = 'en'): Promise<void> {
    return this.setJson(`catalog:product:${slug}:${locale}`, value);
  }

  getPublicFilters<T>(key: string): Promise<T | null> {
    return this.getJson<T>(`${PUBLIC_FILTERS_KEY}:${key}`);
  }

  setPublicFilters(key: string, value: unknown): Promise<void> {
    return this.setJson(`${PUBLIC_FILTERS_KEY}:${key}`, value);
  }

  getPublicRelated<T>(slug: string, locale = 'en'): Promise<T | null> {
    return this.getJson<T>(`catalog:product:${slug}:related:${locale}`);
  }

  setPublicRelated(slug: string, value: unknown, locale = 'en'): Promise<void> {
    return this.setJson(`catalog:product:${slug}:related:${locale}`, value);
  }

  getHotDealsStrip<T>(key: string): Promise<T | null> {
    return this.getJson<T>(`catalog:hot-deals:strip:${key}`);
  }

  setHotDealsStrip(key: string, value: unknown): Promise<void> {
    return this.setJson(`catalog:hot-deals:strip:${key}`, value);
  }

  getHotDealsList<T>(hash: string): Promise<T | null> {
    return this.getJson<T>(`catalog:hot-deals:list:${hash}`);
  }

  setHotDealsList(hash: string, value: unknown): Promise<void> {
    return this.setJson(`catalog:hot-deals:list:${hash}`, value);
  }

  /** Drop every public catalog key after an admin write. */
  async invalidate(): Promise<void> {
    try {
      const listKeys = await this.redis.keys('catalog:list:*');
      const productKeys = await this.redis.keys('catalog:product:*');
      const filterKeys = await this.redis.keys('catalog:filters:*');
      const hotDealKeys = await this.redis.keys('catalog:hot-deals:*');
      const keys = [
        PUBLIC_BRANDS_KEY,
        PUBLIC_CATEGORIES_KEY,
        ...listKeys,
        ...productKeys,
        ...filterKeys,
        ...hotDealKeys,
      ];
      if (keys.length > 0) await this.redis.del(...keys);
    } catch (error) {
      this.logger.warn(
        `Catalog cache invalidate failed: ${describeError(error)}`,
      );
    }
  }

  private async getJson<T>(key: string): Promise<T | null> {
    try {
      const raw = await this.redis.get(key);
      return raw ? (JSON.parse(raw) as T) : null;
    } catch (error) {
      this.logger.warn(`Catalog cache read failed: ${describeError(error)}`);
      return null;
    }
  }

  private async setJson(key: string, value: unknown): Promise<void> {
    try {
      await this.redis.set(
        key,
        JSON.stringify(value),
        'EX',
        PUBLIC_TTL_SECONDS,
      );
    } catch (error) {
      this.logger.warn(`Catalog cache write failed: ${describeError(error)}`);
    }
  }
}
