import { Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { sqlRows } from '../../common/http/sql-rows.js';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';

const LIMIT = 5;

/** `%` and `_` are searched for as typed. */
const contains = (text: string) => `%${text.replace(/[\\%_]/g, '\\$&')}%`;

@Injectable()
export class StaffSearchRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  orders(text: string) {
    const like = contains(text);
    return this.rows<{
      orderNumber: string;
      customerName: string;
      totalEtb: string;
      stage: string;
    }>(sql`
      select order_number as "orderNumber", customer_name as "customerName",
        total_etb::text as "totalEtb", stage::text as stage
      from orders
      where order_number ilike ${like} or customer_name ilike ${like} or phone ilike ${like}
      order by lower(order_number) = lower(${text}) desc, placed_at desc
      limit ${LIMIT}`);
  }

  products(text: string) {
    const like = contains(text);
    return this.rows<{
      id: string;
      name: string;
      sku: string;
      image: string | null;
      available: number;
    }>(sql`
      select p.id, p.name, p.sku,
        (select pi.url from product_images pi where pi.product_id = p.id
          order by pi.sort_order limit 1) as image,
        (p.stock_qty - p.reserved_qty)::int as available
      from products p
      where p.status <> 'archived' and (p.name ilike ${like} or p.sku ilike ${like})
      order by lower(p.sku) = lower(${text}) desc, p.name ilike ${contains(text).slice(1)} desc, p.name
      limit ${LIMIT}`);
  }

  customers(text: string) {
    const like = contains(text);
    return this.rows<{
      id: string;
      name: string;
      phone: string | null;
      email: string | null;
    }>(sql`
      select id, full_name as name, phone, email
      from customers
      where full_name ilike ${like} or phone ilike ${like} or email ilike ${like}
      order by last_order_at desc nulls last, created_at desc
      limit ${LIMIT}`);
  }

  private async rows<T>(query: SQL): Promise<T[]> {
    return sqlRows<T>(await this.db.execute(query));
  }
}
