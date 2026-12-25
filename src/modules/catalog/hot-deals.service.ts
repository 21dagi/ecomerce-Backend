import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { CatalogCache } from './catalog.cache.js';
import type { HotDealsListQuery, HotDealsStripQuery } from './dto/hot-deals.query.js';
import { discountPercent } from './hot-deals.rank.js';
import { HotDealsRepository } from './hot-deals.repository.js';
import { ProductsRepository, type PublicProduct, type PublicProductQuery } from './products.repository.js';
import { parseCatalogLocale } from './catalog-locale.js';

export type HotDealProduct = PublicProduct & {
  weekSold: number;
  discountPercent: number;
};

@Injectable()
export class HotDealsService {
  constructor(
    private readonly products: ProductsRepository,
    private readonly hotDeals: HotDealsRepository,
    private readonly cache: CatalogCache,
  ) {}

  async listStrip(query: HotDealsStripQuery) {
    const locale = parseCatalogLocale(query.locale);
    const limit = query.limit ?? 16;
    const cacheKey = `${locale}:${limit}`;
    const cached = await this.cache.getHotDealsStrip<{
      items: HotDealProduct[];
      maxDiscountPercent: number;
    }>(cacheKey);
    if (cached) return cached;

    const listed = await this.products.listPublic({
      locale,
      sort: 'week_sold',
      page: 1,
      limit,
      requireAvailableStock: true,
    });
    const items = await this.decorate(listed.items);
    const payload = {
      items,
      maxDiscountPercent: items.reduce(
        (max, item) => Math.max(max, item.discountPercent),
        0,
      ),
    };
    await this.cache.setHotDealsStrip(cacheKey, payload);
    return payload;
  }

  async listProducts(query: HotDealsListQuery) {
    const normalized = normalizeHotDealsQuery(query);
    const hash = createHash('sha1')
      .update(JSON.stringify(normalized))
      .digest('hex');
    const cached = await this.cache.getHotDealsList<{
      items: HotDealProduct[];
      total: number;
      page: number;
    }>(hash);
    if (cached) return cached;

    const listed = await this.products.listPublic(normalized);
    const payload = {
      items: await this.decorate(listed.items),
      total: listed.total,
      page: normalized.page,
    };
    await this.cache.setHotDealsList(hash, payload);
    return payload;
  }

  private async decorate(items: PublicProduct[]): Promise<HotDealProduct[]> {
    const weekSold = await this.hotDeals.weekSoldByIds(items.map((item) => item.id));
    return items
      .filter((item) => item.stockQty >= 1)
      .map((item) => ({
        ...item,
        weekSold: weekSold.get(item.id) ?? 0,
        discountPercent: discountPercent(
          Number(item.priceEtb),
          Number(item.originalPriceEtb),
        ),
      }));
  }
}

function normalizeHotDealsQuery(query: HotDealsListQuery): PublicProductQuery {
  return {
    q: query.q,
    category: query.category,
    brands: query.brand,
    minPrice: query.minPrice,
    maxPrice: query.maxPrice,
    inStock: true,
    featured: query.featured,
    onSale: query.onSale,
    condition: query.condition,
    ids: query.ids,
    attributes: parseAttributeFilters(query.attributes),
    locale: query.locale ?? 'en',
    sort:
      query.sort && query.sort !== 'relevance'
        ? query.sort
        : query.q
          ? 'relevance'
          : 'week_sold',
    page: query.page ?? 1,
    limit: query.limit ?? 24,
    requireAvailableStock: true,
  };
}

function parseAttributeFilters(raw: string[] | undefined) {
  if (!raw?.length) return undefined;
  const grouped = new Map<string, string[]>();
  for (const item of raw) {
    const split = item.indexOf(':');
    if (split <= 0) continue;
    const slug = item.slice(0, split).trim();
    const value = item.slice(split + 1).trim();
    if (!slug || !value) continue;
    const list = grouped.get(slug) ?? [];
    if (!list.includes(value)) list.push(value);
    grouped.set(slug, list);
  }
  const filters = [...grouped.entries()].map(([slug, values]) => ({
    slug,
    values,
  }));
  return filters.length ? filters : undefined;
}
