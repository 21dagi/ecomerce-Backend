import { sql, type SQL } from 'drizzle-orm';
import {
  brands,
  categories,
  productRatingStats,
  productSalesStats,
  products,
} from '../../../database/schema/index.js';
import type { NormalizedSearchQuery } from './query-normalizer.js';
import type { SearchTsquery } from './tsquery-builder.js';

const IN_STOCK_SQL = sql`(
  case
    when exists (
      select 1 from product_variants v
      where v.product_id = ${products.id} and v.is_active = true
    ) then coalesce((
      select sum(greatest(v.stock_qty - v.reserved_qty, 0))
      from product_variants v
      where v.product_id = ${products.id} and v.is_active = true
    ), 0)
    else greatest(${products.stockQty} - ${products.reservedQty}, 0)
  end
)`;

/** Combined text + business score used when the listing sort is relevance. */
export function searchScoreSql(
  query: NormalizedSearchQuery,
  tsquery: SearchTsquery,
): SQL {
  const prefixMatch = tsquery.prefix
    ? sql`case when ${products.searchVector} @@ to_tsquery('simple', ${tsquery.prefix}) then 1 else 0 end`
    : sql`0`;
  const rank = tsquery.prefix
    ? sql`ts_rank_cd(${products.searchVector}, to_tsquery('simple', ${tsquery.prefix}))`
    : sql`0`;

  return sql`(
    case when lower(${products.sku}) = ${query.text} then 120 else 0 end
    + case when lower(${products.sku}) like ${`${query.text}%`} escape '\\' then 45 else 0 end
    + case when lower(${products.name}) = ${query.text} then 90 else 0 end
    + case when lower(${products.name}) like ${`${query.text}%`} escape '\\' then 36 else 0 end
    + (${prefixMatch} * 18)
    + (${rank} * 55)
    + (word_similarity(${query.text}, ${products.name}) * 28)
    + (word_similarity(${query.text}, ${products.sku}) * 22)
    + (similarity(${query.text}, coalesce(${brands.name}, '')) * 12)
    + (similarity(${query.text}, coalesce(${categories.name}, '')) * 8)
    + (ln(1 + coalesce(${productSalesStats.soldQty}, 0)) * 2.4)
    + (coalesce(${productRatingStats.ratingAvg}, 0)::float * 1.6)
    + case when ${IN_STOCK_SQL} > 0 or ${products.allowBackorder} then 3 else 0 end
    + case when ${products.featured} then 2 else 0 end
  )`;
}

export function inStockSql() {
  return IN_STOCK_SQL;
}
