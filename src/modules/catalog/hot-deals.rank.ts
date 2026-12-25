import { sql } from 'drizzle-orm';
import { orderItems, orders, productSalesStats, products } from '../../database/schema/index.js';

/** Rolling window used by this week's hot-deals ranking. */
export const HOT_DEALS_WINDOW_DAYS = 7;

/**
 * Paid, non-cancelled units sold in the last 7 days.
 * Lifetime sold is only a tie-break when the week is thin.
 */
export function weekSoldSql() {
  return sql`(
    coalesce((
      select sum(${orderItems.quantity})::int
      from ${orderItems}
      inner join ${orders} on ${orders.id} = ${orderItems.orderId}
      where ${orderItems.productId} = ${products.id}
        and ${orders.paymentStatus} = 'success'
        and ${orders.stage} <> 'cancelled'
        and ${orders.placedAt} >= now() - interval '7 days'
    ), 0)
  )`;
}

/** Weekly units dominate; lifetime sold fills gaps when the week has little data. */
export function weekDealScoreSql() {
  return sql`(
    ${weekSoldSql()} * 100000
    + ln(1 + coalesce(${productSalesStats.soldQty}, 0))
  )`;
}

export function discountPercent(priceEtb: number, originalPriceEtb: number) {
  if (!(originalPriceEtb > priceEtb) || originalPriceEtb <= 0) return 0;
  return Math.max(1, Math.round((1 - priceEtb / originalPriceEtb) * 100));
}
