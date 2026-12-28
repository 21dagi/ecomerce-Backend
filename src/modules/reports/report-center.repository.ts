import { Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { writeAudit } from '../../common/audit/write-audit.js';
import { sqlRows } from '../../common/http/sql-rows.js';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import type { ReportFilters } from './dto/report.query.js';
import { reportScope } from './report-scope.js';
import { iso, isTest, LOCAL, localDay, timestamp } from './report-sql.js';
import type { ReportContext, ReportDefinition } from './report-tables.js';
import type { ReportWindow } from './report-window.js';

export type ReportRow = Record<string, string | number | null>;

export interface TablePage {
  /** Column of the report. The caller checks it. */
  sort: string;
  dir: 'asc' | 'desc';
  q?: string;
  limit: number;
  offset: number;
}

export interface OverviewFigures {
  current: boolean;
  sales: string;
  orders: number;
  paidOrders: number;
  units: number;
  buyers: number;
}

const FIGURES = sql`
  coalesce(sum(amount) filter (where paid), 0)::text as sales,
  count(*)::int as orders,
  (count(*) filter (where paid))::int as "paidOrders",
  coalesce(sum(units) filter (where paid), 0)::int as units,
  (count(distinct buyer) filter (where paid))::int as buyers`;

@Injectable()
export class ReportCenterRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async firstOrderAt(): Promise<Date | null> {
    const [row] = await this.rows<{ at: string | null }>(
      sql`select ${iso('min(o.placed_at)')} as at from orders o where not ${isTest('o')}`,
    );
    return row?.at ? new Date(row.at) : null;
  }

  /** One page of a report, how many rows it has, and what its columns add up to. */
  async table(
    definition: ReportDefinition,
    context: ReportContext,
    page: TablePage,
  ) {
    const withRows = sql`with ${reportScope(context.window, context.filters)},
      r as (${definition.query(context)})`;
    const texts = definition.columns.filter((column) => column.kind === 'text');
    const matches = page.q
      ? sql`where concat_ws(' ', ${sql.join(
          texts.map((column) => sql.identifier(column.key)),
          sql`, `,
        )}) ilike ${`%${page.q.replace(/[\\%_]/g, '\\$&')}%`}`
      : sql``;
    const sums = definition.columns
      .filter((column) => column.total)
      .map(({ key, kind }) => {
        const column = sql.identifier(key);
        // Money stays an exact decimal. A sum of counts would be a BigInt.
        const type = sql.raw(kind === 'money' ? 'numeric' : 'float8');
        return sql`, coalesce(sum(${column}), 0)::${type} as ${column}`;
      });
    const [rows, [totals]] = await Promise.all([
      this.rows<ReportRow>(sql`${withRows} select * from r ${matches}
        order by ${sql.identifier(page.sort)} ${sql.raw(page.dir)} nulls last, key
        limit ${page.limit} offset ${page.offset}`),
      this.rows<ReportRow>(sql`${withRows}
        select count(*)::int as count ${sql.join(sums)} from r ${matches}`),
    ]);
    const { count, ...added } = totals!;
    return { rows, count: Number(count), totals: added };
  }

  figures(w: ReportWindow, f: ReportFilters) {
    return this.rows<
      OverviewFigures & {
        returningBuyers: number;
        discounts: string;
        delivery: string;
      }
    >(sql`
      with ${reportScope(w, f)}
      select current, ${FIGURES},
        coalesce(sum(discount_etb) filter (where paid), 0)::text as discounts,
        coalesce(sum(delivery_fee_etb) filter (where paid), 0)::text as delivery,
        (count(distinct buyer) filter (where paid and exists (
          select 1 from orders e
          where coalesce(e.customer_id::text, e.phone) = od.buyer
            and e.payment_status = 'success' and e.placed_at < od.placed_at
            and not ${isTest('e')}
        )))::int as "returningBuyers"
      from od group by current`);
  }

  /** From the cost prices of today. Units without one are counted apart. */
  profit(w: ReportWindow, f: ReportFilters) {
    return this.rows<{
      current: boolean;
      profit: string;
      uncostedUnits: number;
    }>(sql`
      with ${reportScope(w, f)}
      select current,
        coalesce(sum(line_total_etb - cost_etb * quantity), 0)::text as profit,
        coalesce(sum(quantity) filter (where cost_etb is null), 0)::int as "uncostedUnits"
      from l where paid group by current`);
  }

  /** The period before is moved forward, so both share the same chart points. */
  series(w: ReportWindow, f: ReportFilters) {
    return this.rows<OverviewFigures & { bucket: string }>(sql`
      with ${reportScope(w, f)}
      select current, to_char(date_trunc(${w.unit}, (placed_at ${LOCAL})
          + case when current then interval '0' else make_interval(days => ${w.days}::int) end
        ), 'YYYY-MM-DD') as bucket, ${FIGURES}
      from od group by 1, 2`);
  }

  /** Where every order of the period ended up. */
  outcomes(w: ReportWindow, f: ReportFilters) {
    return this.rows<{
      outcome: string;
      orders: number;
      amountEtb: string;
    }>(sql`
      with ${reportScope(w, f)}
      select case
          when paid then 'paid'
          when stage = 'cancelled' and cancel_reason in ('Payment time ended', 'Not confirmed in time') then 'unpaid'
          when stage = 'cancelled' then 'cancelled'
          when payment_timing = 'post' then 'on_delivery'
          when payment_status = 'awaiting_verification' then 'checking'
          when reservation_expires_at > now() then 'waiting'
          else 'unpaid'
        end as outcome,
        count(*)::int as orders, sum(amount)::text as "amountEtb"
      from od where current group by 1`);
  }

  async refunded(w: ReportWindow, f: ReportFilters) {
    const [row] = await this.rows<{ current: string; previous: string }>(sql`
      with ${reportScope(w, f)}
      select
        coalesce(sum(r.amount_etb) filter (where r.refunded_at >= ${timestamp(w.start)}), 0)::text as current,
        coalesce(sum(r.amount_etb) filter (where r.refunded_at < ${timestamp(w.start)}), 0)::text as previous
      from refunds r
      where r.status = 'refunded' and r.refunded_at < ${timestamp(w.end)}
        and r.refunded_at >= ${timestamp(w.previousStart)}
        and exists (select 1 from order_items i join p on p.id = i.product_id
          where i.order_id = r.order_id)`);
    return row!;
  }

  async testOrders(w: ReportWindow, f: ReportFilters) {
    const [row] = await this.rows<{ count: number }>(sql`
      with ${reportScope(w, f)}
      select count(*)::int as count from orders t
      where t.placed_at >= ${timestamp(w.start)} and t.placed_at < ${timestamp(w.end)}
        and ${isTest('t')}
        and exists (select 1 from order_items i join p on p.id = i.product_id
          where i.order_id = t.id)`);
    return row!.count;
  }

  async product(w: ReportWindow, productId: string) {
    const [row] = await this.rows<{
      id: string;
      name: string;
      sku: string;
      image: string | null;
      status: string;
      category: string | null;
      brand: string | null;
      priceEtb: string;
      costEtb: string | null;
      available: number;
      reserved: number;
      registeredOn: string;
    }>(sql`
      with ${reportScope(w, { product: productId })}
      select p.id, p.name, p.sku, p.image, p.status, p.category, p.brand,
        p.price_etb::text as "priceEtb", p.cost_etb::text as "costEtb",
        p.available, p.reserved, ${localDay('p.created_at')} as "registeredOn"
      from p`);
    return row ?? null;
  }

  /** Names for the filters. Only what has products, archived ones included. */
  async options() {
    const [categories, brands] = await Promise.all([
      this.rows<{ id: string; name: string; parentId: string | null }>(sql`
        select c.id, c.name, c.parent_id as "parentId" from categories c
        where exists (
          select 1 from products p left join categories own on own.id = p.category_id
          where own.id = c.id or own.parent_id = c.id)
        order by c.sort_order, c.name`),
      this.rows<{ id: string; name: string }>(sql`
        select b.id, b.name from brands b
        where exists (select 1 from products p where p.brand_id = b.id)
        order by b.name`),
    ]);
    return { categories, brands };
  }

  async staffName(staffId: string): Promise<string> {
    const [row] = await this.rows<{ name: string }>(
      sql`select full_name as name from staff_users where id = ${staffId}`,
    );
    return row?.name ?? '';
  }

  /** Who took which figures out of the store, and when. */
  async logExport(
    staffUserId: string,
    report: string,
    filters: Record<string, unknown>,
    ip: string | null,
  ) {
    await this.db.transaction((tx) =>
      writeAudit(tx, {
        staffUserId,
        action: 'report.export',
        entity: 'report',
        entityId: null,
        after: { report, ...filters },
        ip,
      }),
    );
  }

  private async rows<T>(query: SQL): Promise<T[]> {
    return sqlRows<T>(await this.db.execute(query));
  }
}
