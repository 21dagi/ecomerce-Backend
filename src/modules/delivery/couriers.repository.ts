import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import { couriers, shipments } from '../../database/schema/index.js';

@Injectable()
export class CouriersRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  list() {
    return this.db.select().from(couriers).orderBy(asc(couriers.name));
  }

  async find(id: string) {
    const [row] = await this.db
      .select()
      .from(couriers)
      .where(eq(couriers.id, id))
      .limit(1);
    return row ?? null;
  }

  async insert(values: typeof couriers.$inferInsert) {
    const [row] = await this.db.insert(couriers).values(values).returning();
    return row!;
  }

  async update(id: string, values: Partial<typeof couriers.$inferInsert>) {
    const [row] = await this.db
      .update(couriers)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(couriers.id, id))
      .returning();
    return row ?? null;
  }

  async remove(id: string) {
    await this.db.delete(couriers).where(eq(couriers.id, id));
  }

  async counts() {
    const rows = await this.db
      .select({
        courierId: shipments.courierId,
        status: shipments.status,
        count: sql<number>`count(*)::int`,
      })
      .from(shipments)
      .where(and(eq(shipments.isCurrent, true)))
      .groupBy(shipments.courierId, shipments.status);
    return rows;
  }
}
