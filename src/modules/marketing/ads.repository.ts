import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, max } from 'drizzle-orm';
import type { Database, Transaction } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import { heroAds, mediaFiles } from '../../database/schema/index.js';

@Injectable()
export class AdsRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  transaction<T>(fn: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.db.transaction(fn);
  }

  listAll() {
    return this.db
      .select()
      .from(heroAds)
      .where(eq(heroAds.placement, 'home_hero'))
      .orderBy(asc(heroAds.sortOrder), asc(heroAds.name));
  }

  async find(id: string) {
    const [row] = await this.db
      .select()
      .from(heroAds)
      .where(eq(heroAds.id, id))
      .limit(1);
    return row ?? null;
  }

  async nextSort(tx: Transaction) {
    const [row] = await tx
      .select({ value: max(heroAds.sortOrder) })
      .from(heroAds)
      .where(eq(heroAds.placement, 'home_hero'));
    return (row?.value ?? 0) + 1;
  }

  async insert(tx: Transaction, values: typeof heroAds.$inferInsert) {
    const [row] = await tx.insert(heroAds).values(values).returning();
    return row!;
  }

  async update(
    tx: Transaction,
    id: string,
    values: Partial<typeof heroAds.$inferInsert>,
  ) {
    const [row] = await tx
      .update(heroAds)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(heroAds.id, id))
      .returning();
    return row ?? null;
  }

  async remove(tx: Transaction, id: string) {
    await tx.delete(heroAds).where(eq(heroAds.id, id));
  }

  async media(id: string) {
    const [row] = await this.db
      .select()
      .from(mediaFiles)
      .where(and(eq(mediaFiles.id, id)))
      .limit(1);
    return row ?? null;
  }
}
