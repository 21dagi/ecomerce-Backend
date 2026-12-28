import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { sqlRows } from '../../common/http/sql-rows.js';
import { addisToday } from '../../common/time/addis-today.js';
import { ENV } from '../../config/env.js';
import type { Env } from '../../config/env.schema.js';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import { LINK_DAYS_AFTER_DELIVERY } from './driver-link.js';
import { addDays } from './request-dates.js';

/** Small, so an answer or a new request never waits for the cleanup. */
const BATCH = 500;
/** Up to 25,000 rows an hour. A larger backlog continues in the next run. */
const MAX_BATCHES = 50;

/**
 * Keeps driver requests small however many are sent. Links stop working on
 * time without this: it only removes what nobody needs any more.
 */
@Injectable()
export class RequestCleanupService {
  private readonly logger = new Logger(RequestCleanupService.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Run by the worker every hour. */
  async clean(): Promise<{ links: number; requests: number }> {
    const links = await this.repeat(() => this.closeLinks());
    const requests = await this.repeat(() => this.deleteUseless());
    if (links + requests > 0) {
      this.logger.log(
        `Closed ${links} driver links and deleted ${requests} old requests`,
      );
    }
    return { links, requests };
  }

  private async repeat(work: () => Promise<number>): Promise<number> {
    let total = 0;
    for (let round = 0; round < MAX_BATCHES; round += 1) {
      const count = await work();
      total += count;
      if (count < BATCH) break;
    }
    return total;
  }

  /**
   * Erases the key of dead links. A driver who opens an ended link reads why
   * for one more day, or until the delivery day is over.
   */
  private async closeLinks(): Promise<number> {
    const today = addisToday();
    const rows = await this.db.execute(sql`
      update delivery_requests set token_hash = null
      where id in (
        select r.id from delivery_requests r
        where r.token_hash is not null and (
          (r.status in ('declined', 'expired', 'withdrawn', 'cancelled')
            and r.updated_at < now() - interval '1 day')
          or (r.status = 'accepted' and (
            r.delivery_date < ${addDays(today, -LINK_DAYS_AFTER_DELIVERY)}::date
            or (r.delivery_date < ${today}::date and not exists (
              select 1 from delivery_request_orders o
              where o.request_id = r.id and o.is_current))
          ))
        )
        limit ${BATCH} for update skip locked
      )
      returning id`);
    return sqlRows(rows).length;
  }

  /**
   * Deletes requests that led to nothing, with their texts, once their orders
   * are done: an open order still shows who refused it. Accepted requests
   * stay, because deliveries point to them. The order keeps its own history.
   */
  private deleteUseless(): Promise<number> {
    return this.db.transaction(async (tx) => {
      const found = sqlRows<{ id: string }>(
        await tx.execute(sql`
          select r.id from delivery_requests r
          where r.status in ('declined', 'expired', 'withdrawn', 'cancelled')
            and r.updated_at < now() - make_interval(days => ${this.env.DRIVER_REQUEST_KEEP_DAYS}::int)
            and not exists (
              select 1 from delivery_request_orders o
              join orders on orders.id = o.order_id
              where o.request_id = r.id
                and orders.stage not in ('delivered', 'cancelled'))
            and not exists (
              select 1 from shipments s where s.delivery_request_id = r.id)
          order by r.id
          limit ${BATCH} for update skip locked`),
      );
      if (found.length === 0) return 0;
      const ids = sql`(${sql.join(
        found.map(({ id }) => sql`${id}::uuid`),
        sql`, `,
      )})`;
      // Sorted, so two workers never wait for each other's totals.
      await tx.execute(sql`
        insert into driver_request_totals as t (driver_id, day, declined,
          expired, withdrawn, cancelled, answers, answer_seconds)
        select r.driver_id, (r.created_at at time zone 'Africa/Addis_Ababa')::date,
          count(*) filter (where r.status = 'declined'),
          count(*) filter (where r.status = 'expired'),
          count(*) filter (where r.status = 'withdrawn'),
          count(*) filter (where r.status = 'cancelled'),
          count(*) filter (where r.status = 'declined'),
          coalesce(round(sum(extract(epoch from r.responded_at - r.created_at))
            filter (where r.status = 'declined')), 0)
        from delivery_requests r where r.id in ${ids}
        group by 1, 2 order by 1, 2
        on conflict (driver_id, day) do update set
          declined = t.declined + excluded.declined,
          expired = t.expired + excluded.expired,
          withdrawn = t.withdrawn + excluded.withdrawn,
          cancelled = t.cancelled + excluded.cancelled,
          answers = t.answers + excluded.answers,
          answer_seconds = t.answer_seconds + excluded.answer_seconds`);
      await tx.execute(
        sql`delete from sms_messages where delivery_request_id in ${ids}`,
      );
      await tx.execute(
        sql`delete from delivery_request_orders where request_id in ${ids}`,
      );
      await tx.execute(sql`delete from delivery_requests where id in ${ids}`);
      return found.length;
    });
  }
}
