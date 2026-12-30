import { Inject, Injectable } from '@nestjs/common';
import { and, eq, gt, inArray, notInArray, sql } from 'drizzle-orm';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import { products, productViewStats } from '../../database/schema/index.js';

@Injectable()
export class ProductViewsRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async isActive(productId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: products.id })
      .from(products)
      .where(and(eq(products.id, productId), eq(products.status, 'active')))
      .limit(1);
    return row !== undefined;
  }

  /** Writes only totals that changed. Products deleted meanwhile are skipped. */
  async save(totals: { productId: string; viewers: number }[]): Promise<void> {
    if (totals.length === 0) return;
    const existing = await this.db
      .select({ id: products.id })
      .from(products)
      .where(
        inArray(
          products.id,
          totals.map((row) => row.productId),
        ),
      );
    const known = new Set(existing.map((row) => row.id));
    const rows = totals.filter((row) => known.has(row.productId));
    if (rows.length === 0) return;
    await this.db
      .insert(productViewStats)
      .values(rows)
      .onConflictDoUpdate({
        target: productViewStats.productId,
        set: { viewers: sql`excluded.viewers`, updatedAt: new Date() },
        setWhere: sql`${productViewStats.viewers} <> excluded.viewers`,
      });
  }

  /** Nobody looked at these in the last days. */
  async clearOthers(productIds: string[]): Promise<void> {
    await this.db
      .update(productViewStats)
      .set({ viewers: 0, updatedAt: new Date() })
      .where(
        and(
          gt(productViewStats.viewers, 0),
          productIds.length
            ? notInArray(productViewStats.productId, productIds)
            : undefined,
        ),
      );
  }
}
