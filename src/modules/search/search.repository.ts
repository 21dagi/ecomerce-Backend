import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lte,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import {
  brands,
  categories,
  productRatingStats,
  productSalesStats,
  products,
} from '../../database/schema/index.js';
import {
  popularScoreSql,
  publicAttributeFilterSql,
  type PublicProductQuery,
} from '../catalog/products.repository.js';
import { weekDealScoreSql } from '../catalog/hot-deals.rank.js';
import { escapeLike, type NormalizedSearchQuery } from './ranking/query-normalizer.js';
import { inStockSql, searchScoreSql } from './ranking/score.js';
import type { SearchTsquery } from './ranking/tsquery-builder.js';

@Injectable()
export class SearchRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async rankPublic(
    query: PublicProductQuery,
    normalized: NormalizedSearchQuery,
    tsquery: SearchTsquery,
  ): Promise<{ ids: string[]; total: number }> {
    return this.db.transaction(async (tx) => {
      await tx.execute(
        sql`select set_config('pg_trgm.word_similarity_threshold', '0.32', true)`,
      );
      const where = this.searchWhere(query, normalized, tsquery);
      const [{ total }] = await tx
        .select({ total: count() })
        .from(products)
        .leftJoin(brands, eq(products.brandId, brands.id))
        .leftJoin(categories, eq(products.categoryId, categories.id))
        .where(where);

      const score = searchScoreSql(normalized, tsquery);
      const order = this.searchOrder(query, score);
      const rows = await tx
        .select({ id: products.id })
        .from(products)
        .leftJoin(brands, eq(products.brandId, brands.id))
        .leftJoin(categories, eq(products.categoryId, categories.id))
        .leftJoin(
          productRatingStats,
          eq(productRatingStats.productId, products.id),
        )
        .leftJoin(
          productSalesStats,
          eq(productSalesStats.productId, products.id),
        )
        .where(where)
        .orderBy(...order)
        .limit(query.limit)
        .offset((query.page - 1) * query.limit);

      return { ids: rows.map((row) => row.id), total: Number(total) };
    });
  }

  async suggestNames(
    normalized: NormalizedSearchQuery,
    tsquery: SearchTsquery,
    category?: string,
    limit = 6,
  ): Promise<string[]> {
    const fakeQuery: PublicProductQuery = {
      q: normalized.raw,
      category,
      sort: 'relevance',
      page: 1,
      limit,
    };
    const ranked = await this.rankPublic(fakeQuery, normalized, tsquery);
    if (!ranked.ids.length) return [];
    const rows = await this.db
      .select({ id: products.id, name: products.name })
      .from(products)
      .where(inArray(products.id, ranked.ids));
    const byId = new Map(rows.map((row) => [row.id, row.name]));
    return ranked.ids.flatMap((id) => {
      const name = byId.get(id);
      return name ? [name] : [];
    });
  }

  private searchWhere(
    query: PublicProductQuery,
    normalized: NormalizedSearchQuery,
    tsquery: SearchTsquery,
  ) {
    const filters: SQL[] = [
      eq(products.status, 'active'),
      or(isNull(products.brandId), eq(brands.status, 'active'))!,
      or(isNull(products.categoryId), eq(categories.status, 'active'))!,
      this.matchSql(normalized, tsquery),
    ];
    if (query.category) {
      filters.push(
        or(
          eq(categories.name, query.category),
          eq(categories.slug, query.category),
          sql`exists (
            select 1 from categories parent
            where parent.id = ${categories.parentId}
              and (parent.name = ${query.category} or parent.slug = ${query.category})
          )`,
        )!,
      );
    }
    for (const attribute of query.attributes ?? []) {
      const values = attribute.values;
      if (!values.length) continue;
      filters.push(publicAttributeFilterSql(products.id, attribute));
    }
    if (query.brands?.length) {
      filters.push(
        or(
          ...query.brands.flatMap((brand) => [
            eq(brands.name, brand),
            eq(brands.slug, brand),
          ]),
        )!,
      );
    }
    if (query.minPrice) filters.push(gte(products.priceEtb, query.minPrice));
    if (query.maxPrice) filters.push(lte(products.priceEtb, query.maxPrice));
    if (query.featured !== undefined) {
      filters.push(eq(products.featured, query.featured));
    }
    if (query.onSale) {
      filters.push(sql`${products.compareEtb} > ${products.priceEtb}`);
    }
    if (query.condition) {
      filters.push(eq(products.condition, query.condition));
    }
    if (query.inStock) {
      filters.push(sql`${inStockSql()} > 0 or ${products.allowBackorder}`);
    }
    return and(...filters);
  }

  private matchSql(
    normalized: NormalizedSearchQuery,
    tsquery: SearchTsquery,
  ): SQL {
    const like = `%${escapeLike(normalized.text)}%`;
    const clauses: SQL[] = [
      sql`${products.sku} ilike ${like} escape '\\'`,
      sql`${products.name} ilike ${like} escape '\\'`,
      sql`${brands.name} ilike ${like} escape '\\'`,
      sql`${categories.name} ilike ${like} escape '\\'`,
      sql`${normalized.text} <% ${products.name}`,
      sql`${normalized.text} <% ${products.sku}`,
      sql`exists (
        select 1 from product_attribute_values pav
        where pav.product_id = ${products.id}
          and pav.value ilike ${like} escape '\\'
      )`,
      sql`exists (
        select 1 from product_extra_specs pes
        where pes.product_id = ${products.id}
          and (pes.label ilike ${like} escape '\\' or pes.value ilike ${like} escape '\\')
      )`,
      sql`exists (
        select 1 from product_accessories pa
        where pa.product_id = ${products.id}
          and pa.label ilike ${like} escape '\\'
      )`,
      sql`exists (
        select 1 from product_tags pt
        where pt.product_id = ${products.id}
          and pt.tag ilike ${like} escape '\\'
      )`,
    ];
    if (tsquery.prefix) {
      clauses.unshift(
        sql`${products.searchVector} @@ to_tsquery('simple', ${tsquery.prefix})`,
      );
    }
    if (tsquery.plain) {
      clauses.unshift(
        sql`${products.searchVector} @@ plainto_tsquery('simple', ${tsquery.plain})`,
      );
    }
    return or(...clauses)!;
  }

  private searchOrder(query: PublicProductQuery, score: SQL) {
    if (query.sort === 'price_asc') {
      return [asc(products.priceEtb), products.name];
    }
    if (query.sort === 'price_desc') {
      return [desc(products.priceEtb), products.name];
    }
    if (query.sort === 'newest') {
      return [
        desc(products.publishedAt),
        desc(products.createdAt),
        products.name,
      ];
    }
    if (query.sort === 'top_rated') {
      return [
        desc(sql`coalesce(${productRatingStats.ratingAvg}, '0')`),
        desc(sql`coalesce(${productRatingStats.ratingCount}, 0)`),
        products.name,
      ];
    }
    if (query.sort === 'popular' || query.sort === 'recommended') {
      return [
        desc(popularScoreSql()),
        desc(sql`coalesce(${productSalesStats.soldQty}, 0)`),
        products.name,
      ];
    }
    if (query.sort === 'week_sold') {
      return [
        desc(weekDealScoreSql()),
        desc(sql`coalesce(${productSalesStats.soldQty}, 0)`),
        products.name,
      ];
    }
    return [desc(score), desc(products.featured), products.name];
  }
}
