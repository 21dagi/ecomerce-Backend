import { Inject, Injectable } from '@nestjs/common';
import { inArray, sql } from 'drizzle-orm';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import { products } from '../../database/schema/index.js';
import { weekSoldSql } from './hot-deals.rank.js';

@Injectable()
export class HotDealsRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async weekSoldByIds(ids: string[]): Promise<Map<string, number>> {
    const sold = new Map<string, number>();
    if (!ids.length) return sold;
    const rows = await this.db
      .select({
        id: products.id,
        weekSold: sql<number>`${weekSoldSql()}`.mapWith(Number),
      })
      .from(products)
      .where(inArray(products.id, ids));
    for (const row of rows) sold.set(row.id, Number(row.weekSold) || 0);
    return sold;
  }
}
