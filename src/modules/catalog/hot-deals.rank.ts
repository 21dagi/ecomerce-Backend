import { sql } from 'drizzle-orm';
import { productPriceHistory, products } from '../../database/schema/index.js';

/**
 * When the current discount became news: the last time the product went on
 * sale, or its sale price dropped further. A cost change, a price rise or a
 * higher "before" price writes history too, but is not a better deal.
 */
function dealSinceSql() {
  return sql`(
    select max(h.created_at)
    from (
      select created_at, price_etb, compare_etb,
        lag(price_etb) over w as last_price,
        lag(compare_etb) over w as last_compare
      from ${productPriceHistory}
      where product_id = ${products.id} and variant_id is null
      window w as (order by created_at, id)
    ) h
    where h.compare_etb > h.price_etb
      and (
        h.last_price is null
        or h.last_compare <= h.last_price
        or h.price_etb < h.last_price
      )
  )`;
}

/**
 * Newest discount first. Within one day the bigger discount wins, so a batch
 * of new prices does not end up in the order staff typed them. A discount set
 * on a draft counts from the day customers could first see it.
 */
export function newestDealOrder() {
  const onSale = sql`${products.compareEtb} > ${products.priceEtb}`;
  return [
    sql`case when ${onSale} then
      (coalesce(greatest(${dealSinceSql()}, ${products.publishedAt}), ${products.createdAt})
        at time zone 'Africa/Addis_Ababa')::date
    end desc nulls last`,
    sql`case when ${onSale} then
      (${products.compareEtb} - ${products.priceEtb}) / ${products.compareEtb}
    end desc nulls last`,
    products.name,
  ];
}

export function discountPercent(priceEtb: number, originalPriceEtb: number) {
  if (!(originalPriceEtb > priceEtb) || originalPriceEtb <= 0) return 0;
  return Math.max(1, Math.round((1 - priceEtb / originalPriceEtb) * 100));
}
