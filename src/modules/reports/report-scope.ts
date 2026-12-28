import { sql, type SQL } from 'drizzle-orm';
import type { ReportFilters } from './dto/report.query.js';
import { isTest, timestamp } from './report-sql.js';
import type { ReportWindow } from './report-window.js';

/** True when only some products count. Money is then their lines, not whole orders. */
export const narrowsProducts = (f: ReportFilters): boolean =>
  Boolean(
    f.category || f.brand || f.product || f.registeredFrom || f.registeredTo,
  );

/**
 * What every report reads from:
 * - `p` products that match the filters
 * - `o` orders of the period and of the one before it
 * - `l` order lines of `o` with a product of `p`
 * - `od` orders of `o` with such a line, and their `amount`
 * - `s` totals per product
 */
export function reportScope(w: ReportWindow, f: ReportFilters): SQL {
  const match: SQL[] = [sql`true`];
  if (f.category) {
    match.push(sql`(c.id = ${f.category} or c.parent_id = ${f.category})`);
  }
  if (f.brand) match.push(sql`p.brand_id = ${f.brand}`);
  if (f.product) match.push(sql`p.id = ${f.product}`);
  if (f.registeredFrom) {
    match.push(
      sql`p.created_at >= ${`${f.registeredFrom}T00:00:00+03:00`}::timestamptz`,
    );
  }
  if (f.registeredTo) {
    match.push(
      sql`p.created_at < ${`${f.registeredTo}T00:00:00+03:00`}::timestamptz + interval '1 day'`,
    );
  }
  const amount = narrowsProducts(f)
    ? sql.raw('x.lines_etb')
    : sql.raw('o.total_etb');

  return sql`
    p as (
      select p.id, p.name, p.sku, p.status::text as status, p.price_etb,
        p.compare_etb, p.cost_etb, p.low_stock_at, p.created_at,
        c.id as category_id, c.name as category, c.slug as category_slug,
        coalesce(parent.id, c.id) as root_id,
        coalesce(parent.name, c.name) as root,
        coalesce(parent.slug, c.slug) as root_slug,
        b.id as brand_id, b.name as brand,
        (select pi.url from product_images pi where pi.product_id = p.id
          order by pi.sort_order limit 1) as image,
        coalesce(v.available, p.stock_qty - p.reserved_qty)::int as available,
        coalesce(v.reserved, p.reserved_qty)::int as reserved
      from products p
      left join categories c on c.id = p.category_id
      left join categories parent on parent.id = c.parent_id
      left join brands b on b.id = p.brand_id
      left join lateral (
        select sum(pv.stock_qty - pv.reserved_qty) as available,
          sum(pv.reserved_qty) as reserved
        from product_variants pv where pv.product_id = p.id and pv.is_active
      ) v on true
      where ${sql.join(match, sql` and `)}
    ),
    o as (
      select orders.*,
        orders.placed_at >= ${timestamp(w.start)} as current,
        orders.payment_status = 'success' as paid,
        coalesce(orders.customer_id::text, orders.phone) as buyer
      from orders
      where not ${isTest('orders')} and (
        (orders.placed_at >= ${timestamp(w.start)}
          and orders.placed_at < ${timestamp(w.end)})
        or (orders.placed_at >= ${timestamp(w.previousStart)}
          and orders.placed_at < ${timestamp(w.previousEnd)})
      )
    ),
    l as (
      select i.order_id, i.product_id, i.variant_id, i.quantity,
        i.line_total_etb, o.current, o.paid, o.stage, o.payment_timing,
        p.cost_etb, p.category_id, p.root_id, p.brand_id
      from o join order_items i on i.order_id = o.id
      join p on p.id = i.product_id
    ),
    od as (
      select o.*, x.units, ${amount} as amount
      from o join (
        select order_id, sum(quantity)::int as units,
          sum(line_total_etb) as lines_etb
        from l group by 1
      ) x on x.order_id = o.id
    ),
    s as (select product_id, ${salesColumns} from l group by 1)`;
}

/** Ordered counts every order. Sold and money count the paid ones. */
export const salesColumns = sql.raw(`
  (count(distinct order_id) filter (where current))::int as orders,
  coalesce(sum(quantity) filter (where current), 0)::int as ordered,
  coalesce(sum(quantity) filter (where current and paid), 0)::int as sold,
  coalesce(sum(line_total_etb) filter (where current and paid), 0) as sales,
  coalesce(sum(line_total_etb) filter (where not current and paid), 0) as previous,
  sum(line_total_etb - cost_etb * quantity) filter (where current and paid) as profit`);
