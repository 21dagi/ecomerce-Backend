import { Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { sqlRows } from '../../common/http/sql-rows.js';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import type { DashboardWindow } from './dashboard-window.js';
import { isTest, LOCAL } from './report-sql.js';

export interface MetricRow {
  current: boolean;
  salesEtb: string;
  paidOrders: number;
  orders: number;
  buyers: number;
}

@Injectable()
export class DashboardRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  /** Orders placed in the period or in the one before it, as `o`. */
  private orders(w: DashboardWindow): SQL {
    return sql`o as (
      select orders.*,
        orders.placed_at >= ${w.start.toISOString()}::timestamptz as current,
        orders.payment_status = 'success' as paid,
        coalesce(orders.customer_id::text, orders.phone) as buyer
      from orders
      where not ${isTest('orders')} and (
        (orders.placed_at >= ${w.start.toISOString()}::timestamptz
          and orders.placed_at <= ${w.end.toISOString()}::timestamptz)
        or (orders.placed_at >= ${w.previousStart.toISOString()}::timestamptz
          and orders.placed_at <= ${w.previousEnd.toISOString()}::timestamptz)
      )
    )`;
  }

  totals(w: DashboardWindow) {
    return this.rows<MetricRow & { returningBuyers: number }>(sql`
      with ${this.orders(w)}
      select current,
        coalesce(sum(total_etb) filter (where paid), 0)::text as "salesEtb",
        (count(*) filter (where paid))::int as "paidOrders",
        count(*)::int as orders,
        (count(distinct buyer) filter (where paid))::int as buyers,
        (count(distinct buyer) filter (where paid and exists (
          select 1 from orders e
          where coalesce(e.customer_id::text, e.phone) = o.buyer
            and e.payment_status = 'success' and e.placed_at < o.placed_at
            and not ${isTest('e')}
        )))::int as "returningBuyers"
      from o group by current`);
  }

  /** `bucket` counts hours or days from the start of its own period. */
  series(w: DashboardWindow) {
    const bucket =
      w.unit === 'hour'
        ? sql`extract(hour from placed_at ${LOCAL})::int`
        : sql`(placed_at ${LOCAL})::date - (case when current
            then ${w.start.toISOString()}::timestamptz
            else ${w.previousStart.toISOString()}::timestamptz end ${LOCAL})::date`;
    return this.rows<MetricRow & { bucket: number }>(sql`
      with ${this.orders(w)}
      select current, ${bucket} as bucket,
        coalesce(sum(total_etb) filter (where paid), 0)::text as "salesEtb",
        (count(*) filter (where paid))::int as "paidOrders",
        count(*)::int as orders,
        (count(distinct buyer) filter (where paid))::int as buyers
      from o group by 1, 2`);
  }

  async testOrders(w: DashboardWindow) {
    const [row] = await this.rows<{ count: number }>(sql`
      select count(*)::int as count from orders o
      where o.placed_at >= ${w.start.toISOString()}::timestamptz and ${isTest('o')}`);
    return row!.count;
  }

  /** Where every order of the period ended up. */
  outcomes(w: DashboardWindow) {
    return this.rows<{
      outcome: string;
      orders: number;
      amountEtb: string;
    }>(sql`
      with ${this.orders(w)}
      select case
          when paid then 'paid'
          when stage = 'cancelled' and cancel_reason in ('Payment time ended', 'Not confirmed in time') then 'unpaid'
          when stage = 'cancelled' then 'cancelled'
          when payment_timing = 'post' then 'on_delivery'
          when payment_status = 'awaiting_verification' then 'checking'
          when reservation_expires_at > now() then 'waiting'
          else 'unpaid'
        end as outcome,
        count(*)::int as orders, sum(total_etb)::text as "amountEtb"
      from o where current group by 1`);
  }

  paymentMethods(w: DashboardWindow) {
    return this.rows<{ method: string; orders: number; salesEtb: string }>(sql`
      with ${this.orders(w)}
      select lower(coalesce(nullif(p.gateway_method, ''), p.method::text)) as method,
        count(*)::int as orders, sum(p.amount_etb)::text as "salesEtb"
      from o join payments p on p.order_id = o.id and p.status = 'success'
      where o.current and o.paid
      group by 1 order by sum(p.amount_etb) desc`);
  }

  /** Subcategories are counted in their parent. */
  categories(w: DashboardWindow) {
    return this.rows<{ name: string; units: number; salesEtb: string }>(sql`
      with ${this.orders(w)}
      select coalesce(parent.name, c.name, 'No category') as name,
        sum(i.quantity)::int as units, sum(i.line_total_etb)::text as "salesEtb"
      from o join order_items i on i.order_id = o.id
      join products p on p.id = i.product_id
      left join categories c on c.id = p.category_id
      left join categories parent on parent.id = c.parent_id
      where o.current and o.paid
      group by 1 order by sum(i.line_total_etb) desc`);
  }

  zones(w: DashboardWindow) {
    return this.rows<{ name: string; orders: number; salesEtb: string }>(sql`
      with ${this.orders(w)}
      select delivery_zone_name as name, count(*)::int as orders,
        sum(total_etb)::text as "salesEtb"
      from o where current and paid
      group by 1 order by sum(total_etb) desc`);
  }

  products(w: DashboardWindow) {
    return this.rows<{
      productId: string;
      name: string;
      image: string | null;
      units: number;
      salesEtb: string;
      previousSalesEtb: string;
      available: number;
    }>(sql`
      with ${this.orders(w)}
      select p.id as "productId", p.name,
        (select pi.url from product_images pi where pi.product_id = p.id
          order by pi.sort_order limit 1) as image,
        coalesce(sum(i.quantity) filter (where o.current), 0)::int as units,
        coalesce(sum(i.line_total_etb) filter (where o.current), 0)::text as "salesEtb",
        coalesce(sum(i.line_total_etb) filter (where not o.current), 0)::text as "previousSalesEtb",
        coalesce(
          (select sum(v.stock_qty - v.reserved_qty) from product_variants v
            where v.product_id = p.id and v.is_active),
          p.stock_qty - p.reserved_qty
        )::int as available
      from o join order_items i on i.order_id = o.id
      join products p on p.id = i.product_id
      where o.paid
      group by p.id
      having sum(i.quantity) filter (where o.current) > 0
      order by sum(i.line_total_etb) filter (where o.current) desc, p.name
      limit 7`);
  }

  /**
   * What can still be sold, per product or variant, at or under its low-stock
   * level. `soldPerDay` is the pace of the last 30 days.
   */
  stock() {
    return this.rows<{
      productId: string;
      name: string;
      image: string | null;
      available: number;
      sold30: number;
      outCount: number;
      lowCount: number;
    }>(sql`
      with sold as (
        select i.product_id, i.variant_id, sum(i.quantity)::int as units
        from order_items i join orders o on o.id = i.order_id
        where o.placed_at >= now() - interval '30 days' and o.stage <> 'cancelled'
          and (o.payment_status = 'success' or o.payment_timing = 'post')
          and not ${isTest('o')}
        group by 1, 2
      ), unit as (
        select p.id, p.name || coalesce(', ' || v.name, '') as name,
          coalesce(v.stock_qty - v.reserved_qty, p.stock_qty - p.reserved_qty) as available,
          p.low_stock_at, coalesce(s.units, 0) as sold30
        from products p
        left join product_variants v on v.product_id = p.id
        left join sold s on s.product_id = p.id
          and s.variant_id is not distinct from v.id
        where p.status = 'active' and (v.id is null or v.is_active)
      )
      select id as "productId", name,
        (select pi.url from product_images pi where pi.product_id = unit.id
          order by pi.sort_order limit 1) as image,
        available::int, sold30::int,
        (count(*) filter (where available <= 0) over ())::int as "outCount",
        (count(*) filter (where available > 0) over ())::int as "lowCount"
      from unit where available <= low_stock_at
      order by available <= 0 desc,
        case when available <= 0 then -sold30 else available::numeric / nullif(sold30, 0) end nulls last,
        available, name
      limit 6`);
  }

  /** Orders placed per weekday (1 is Monday) and three-hour slot. */
  busyHours(w: DashboardWindow) {
    return this.rows<{ day: number; slot: number; orders: number }>(sql`
      with ${this.orders(w)}
      select extract(isodow from placed_at ${LOCAL})::int as day,
        floor(extract(hour from placed_at ${LOCAL}) / 3)::int as slot,
        count(*)::int as orders
      from o where current group by 1, 2`);
  }

  /** Typical minutes per step: half of the orders were faster. */
  async steps(w: DashboardWindow) {
    const median = (from: string, to: string, current: boolean) => {
      const [start, end] = current
        ? [w.start, w.end]
        : [w.previousStart, w.previousEnd];
      return sql`(select (percentile_cont(0.5) within group (
          order by extract(epoch from ${sql.raw(to)} - ${sql.raw(from)}) / 60
        ))::float8 from orders
        where ${sql.raw(to)} >= ${start.toISOString()}::timestamptz
          and ${sql.raw(to)} <= ${end.toISOString()}::timestamptz
          and ${sql.raw(from)} is not null)`;
    };
    const steps = [
      ['confirm', 'placed_at', 'confirmed_at'],
      ['pack', 'confirmed_at', 'packed_at'],
      ['deliver', 'packed_at', 'delivered_at'],
    ] as const;
    return this.rows<{
      step: string;
      minutes: number | null;
      previousMinutes: number | null;
    }>(
      sql.join(
        steps.map(
          ([step, from, to]) =>
            sql`select ${step}::text as step, ${median(from, to, true)} as minutes, ${median(from, to, false)} as "previousMinutes"`,
        ),
        sql` union all `,
      ),
    );
  }

  /** Work that is waiting right now, whatever the chosen period. */
  async queue() {
    const [row] = await this.rows<{
      confirm: number;
      confirmOldestAt: string | null;
      confirmDueAt: string | null;
      proofs: number;
      proofsEtb: string;
      proofsOldestAt: string | null;
      unpaid: number;
      unpaidEtb: string;
      unpaidDueAt: string | null;
      pack: number;
      packOldestAt: string | null;
      send: number;
      sendOldestAt: string | null;
      onTheWay: number;
      onTheWayOldestAt: string | null;
      cash: number;
      cashEtb: string;
      refunds: number;
      refundsEtb: string;
    }>(sql`
      with w as (
        select *,
          stage = 'new' and (payment_status = 'success' or payment_timing = 'post') as to_confirm,
          stage = 'new' and payment_timing = 'pre' and payment_status = 'awaiting_verification' as proof,
          stage = 'new' and payment_timing = 'pre' and payment_status in ('pending', 'failed')
            and reservation_expires_at > now() as payable,
          stage = 'delivered' and payment_timing = 'post' and payment_status <> 'success' as cash_due
        from orders
      )
      select
        (count(*) filter (where to_confirm))::int as confirm,
        min(placed_at) filter (where to_confirm) as "confirmOldestAt",
        min(reservation_expires_at) filter (where to_confirm and payment_status <> 'success') as "confirmDueAt",
        (count(*) filter (where proof))::int as proofs,
        coalesce(sum(total_etb) filter (where proof), 0)::text as "proofsEtb",
        min(placed_at) filter (where proof) as "proofsOldestAt",
        (count(*) filter (where payable))::int as unpaid,
        coalesce(sum(total_etb) filter (where payable), 0)::text as "unpaidEtb",
        min(reservation_expires_at) filter (where payable) as "unpaidDueAt",
        (count(*) filter (where stage = 'confirmed'))::int as pack,
        min(confirmed_at) filter (where stage = 'confirmed') as "packOldestAt",
        (count(*) filter (where stage = 'packed'))::int as send,
        min(packed_at) filter (where stage = 'packed') as "sendOldestAt",
        (count(*) filter (where stage = 'dispatched'))::int as "onTheWay",
        min(dispatched_at) filter (where stage = 'dispatched') as "onTheWayOldestAt",
        (count(*) filter (where cash_due))::int as cash,
        coalesce(sum(total_etb) filter (where cash_due), 0)::text as "cashEtb",
        (select count(*)::int from refunds where status = 'requested') as refunds,
        (select coalesce(sum(amount_etb), 0)::text from refunds where status = 'requested') as "refundsEtb"
      from w`);
    return row!;
  }

  private async rows<T>(query: SQL): Promise<T[]> {
    return sqlRows<T>(await this.db.execute(query));
  }
}
