import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, sql } from 'drizzle-orm';
import { sqlRows } from '../../common/http/sql-rows.js';
import type { Database, Transaction } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import { customerAddresses } from '../../database/schema/index.js';

export type SavedPlaceRow = typeof customerAddresses.$inferSelect;
type SavedPlaceValues = Omit<
  typeof customerAddresses.$inferInsert,
  'id' | 'customerId' | 'createdAt' | 'updatedAt'
>;

export type RecentPlaceRow = {
  placeId: string | null;
  placeName: string;
  lat: number;
  lng: number;
  address: string;
};

/** Places a customer saved, and the ones their orders went to. */
@Injectable()
export class CustomerPlacesRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  transaction<T>(run: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.db.transaction(run);
  }

  /** Two tabs of one customer save one after the other. */
  async lockCustomer(tx: Transaction, customerId: string) {
    await tx.execute(
      sql`select 1 from customers where id = ${customerId} for no key update`,
    );
  }

  list(
    customerId: string,
    executor: Database | Transaction = this.db,
  ): Promise<SavedPlaceRow[]> {
    return executor
      .select()
      .from(customerAddresses)
      .where(eq(customerAddresses.customerId, customerId))
      .orderBy(
        desc(customerAddresses.isDefault),
        desc(customerAddresses.createdAt),
      );
  }

  /** Where the last orders went, each destination once, the latest first. */
  async recent(customerId: string, limit: number): Promise<RecentPlaceRow[]> {
    const result = await this.db.execute(sql`
      select place_id, place_name, place_lat, place_lng, delivery_address
      from (
        select distinct on (place_name, place_lat, place_lng, lower(delivery_address))
          place_id, place_name, place_lat, place_lng, delivery_address, placed_at
        from orders
        where customer_id = ${customerId} and place_name is not null
        order by place_name, place_lat, place_lng, lower(delivery_address), placed_at desc
      ) latest
      order by placed_at desc
      limit ${limit}
    `);
    return sqlRows<{
      place_id: string | null;
      place_name: string;
      place_lat: number;
      place_lng: number;
      delivery_address: string;
    }>(result).map((row) => ({
      placeId: row.place_id,
      placeName: row.place_name,
      lat: row.place_lat,
      lng: row.place_lng,
      address: row.delivery_address,
    }));
  }

  /** The database allows one default, so the old one goes first. */
  async clearDefault(tx: Transaction, customerId: string) {
    await tx
      .update(customerAddresses)
      .set({ isDefault: false })
      .where(
        and(
          eq(customerAddresses.customerId, customerId),
          eq(customerAddresses.isDefault, true),
        ),
      );
  }

  async insert(tx: Transaction, customerId: string, values: SavedPlaceValues) {
    await tx.insert(customerAddresses).values({ ...values, customerId });
  }

  async update(tx: Transaction, id: string, values: Partial<SavedPlaceValues>) {
    await tx
      .update(customerAddresses)
      .set(values)
      .where(eq(customerAddresses.id, id));
  }

  async remove(tx: Transaction, id: string) {
    await tx.delete(customerAddresses).where(eq(customerAddresses.id, id));
  }
}
