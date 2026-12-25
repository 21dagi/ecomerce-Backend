import { Inject, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { desc, eq } from 'drizzle-orm';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import {
  categories,
  searchHints,
  searchQueries,
  searchTermStats,
} from '../../database/schema/index.js';
import {
  localizedName,
  parseCatalogLocale,
} from '../catalog/catalog-locale.js';
import type { PublicProductQuery } from '../catalog/products.repository.js';
import type { RecordSearchBody, SearchHintsQuery } from './dto/search.body.js';
import { normalizeSearchQuery } from './ranking/query-normalizer.js';
import { buildSearchTsquery } from './ranking/tsquery-builder.js';
import { SearchCache } from './search.cache.js';
import { SearchRepository } from './search.repository.js';

@Injectable()
export class SearchService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly search: SearchRepository,
    private readonly cache: SearchCache,
  ) {}

  async rankPublic(
    query: PublicProductQuery,
  ): Promise<{ ids: string[]; total: number }> {
    if (!query.q?.trim()) return { ids: [], total: 0 };
    const hash = createHash('sha256')
      .update(JSON.stringify(query))
      .digest('hex')
      .slice(0, 32);
    const cached = await this.cache.getRanked<{ ids: string[]; total: number }>(
      hash,
    );
    if (cached) return cached;
    const normalized = normalizeSearchQuery(query.q);
    const tsquery = buildSearchTsquery(normalized.tokens, normalized.text);
    const ranked = await this.search.rankPublic(query, normalized, tsquery);
    await this.cache.setRanked(hash, ranked);
    return ranked;
  }

  async hints(query: SearchHintsQuery) {
    const locale = parseCatalogLocale(query.locale);
    const needle = query.q?.trim() ?? '';
    const [hintRows, trendingRows, categoryRows] = await Promise.all([
      this.db
        .select()
        .from(searchHints)
        .where(eq(searchHints.isActive, true))
        .orderBy(searchHints.sortOrder),
      this.db
        .select()
        .from(searchTermStats)
        .orderBy(desc(searchTermStats.isPinned), desc(searchTermStats.searchCount))
        .limit(8),
      this.db
        .select({
          name: categories.name,
          nameAm: categories.nameAm,
          nameOm: categories.nameOm,
        })
        .from(categories)
        .where(eq(categories.status, 'active')),
    ]);

    const hints = hintRows
      .filter((row) => row.locale === locale || row.locale === 'en')
      .map((row) => row.text);
    const trending = trendingRows.map((row) => row.displayQuery);
    const categoryHints = categoryRows.map((row) =>
      localizedName(locale, row.name, row.nameAm, row.nameOm),
    );
    const fallback = [...hints, ...trending, ...categoryHints].filter(Boolean);

    let suggestions: string[] = [];
    if (needle) {
      const normalized = normalizeSearchQuery(needle);
      const tsquery = buildSearchTsquery(normalized.tokens, normalized.text);
      suggestions = await this.search.suggestNames(
        normalized,
        tsquery,
        query.category,
      );
    }

    return {
      hints: hints.length ? hints : categoryHints.slice(0, 8),
      trending: trending.length ? trending : categoryHints.slice(0, 5),
      popular: (trending.length ? trending : categoryHints).slice(0, 5),
      suggestions,
      placeholders: fallback.slice(0, 8),
    };
  }

  async record(body: RecordSearchBody) {
    const normalized = body.query.trim().toLowerCase();
    await this.db.insert(searchQueries).values({
      query: body.query.trim(),
      queryNormalized: normalized,
      resultCount: body.resultCount ?? null,
      locale: body.locale ?? 'en',
      filters: body.category ? { category: body.category } : null,
    });
    const [existing] = await this.db
      .select()
      .from(searchTermStats)
      .where(eq(searchTermStats.queryNormalized, normalized))
      .limit(1);
    if (existing) {
      await this.db
        .update(searchTermStats)
        .set({
          searchCount: existing.searchCount + 1,
          lastSearchedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(searchTermStats.queryNormalized, normalized));
    } else {
      await this.db.insert(searchTermStats).values({
        queryNormalized: normalized,
        displayQuery: body.query.trim(),
        searchCount: 1,
        lastSearchedAt: new Date(),
      });
    }
    return { recorded: true };
  }
}
