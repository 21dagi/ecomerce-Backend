import { Inject, Injectable } from '@nestjs/common';
import { and, asc, between, desc, eq, sql, type SQL } from 'drizzle-orm';
import type { Database, Transaction } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import { placeDistances, places } from '../../database/schema/index.js';
import type { LatLng } from './geo.js';
import type { ListPlacesQuery } from './dto/list-places.query.js';

export type PlaceRow = typeof places.$inferSelect;
export type PlaceKind = PlaceRow['kind'];

/** Distances from the place deliveries start now. */
const FROM_ACTIVE = and(
  eq(placeDistances.placeId, places.id),
  sql`${placeDistances.originId} = (select id from delivery_origins where status = 'active')`,
);

/** With fewer answers than this, a second try lets more letters differ. */
const FEW = 3;
const LOOSE_SIMILARITY = 0.4;
/** About 3 km. Farther away, a name says nothing about a point. */
const NEAR_DEGREES = 0.03;

const FOUND = {
  id: places.id,
  name: places.name,
  nameAm: places.nameAm,
  kind: places.kind,
  area: places.area,
  meters: placeDistances.meters,
  source: placeDistances.source,
};

@Injectable()
export class PlacesRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  /** `key` comes from `placeKey`, so it has only letters, digits and spaces. */
  async search(key: string, limit: number, offset: number) {
    const found = await this.find(this.db, key, limit, offset);
    if (found.length >= FEW || offset > 0) return found;
    return this.db.transaction(async (tx) => {
      await tx.execute(
        sql`select set_config('pg_trgm.word_similarity_threshold', ${String(LOOSE_SIMILARITY)}, true)`,
      );
      return this.find(tx, key, limit, 0);
    });
  }

  private find(
    db: Database | Transaction,
    key: string,
    limit: number,
    offset: number,
  ) {
    return db
      .select(FOUND)
      .from(places)
      .innerJoin(placeDistances, FROM_ACTIVE)
      .where(and(eq(places.hidden, false), matches(key)))
      .orderBy(
        // Close to the store wins between places that match equally well.
        sql`${matchScore(key)} + ${places.importance} / 100.0 - least(${placeDistances.meters}, 100000) / 100000.0 desc`,
        asc(places.id),
      )
      .limit(limit)
      .offset(offset);
  }

  async findDistance(id: string) {
    const [row] = await this.db
      .select({ ...FOUND, lat: places.lat, lng: places.lng })
      .from(places)
      .innerJoin(placeDistances, FROM_ACTIVE)
      .where(and(eq(places.id, id), eq(places.hidden, false)));
    return row ?? null;
  }

  async nearest({ lat, lng }: LatLng) {
    const [row] = await this.db
      .select({ name: places.name, kind: places.kind, area: places.area })
      .from(places)
      .where(
        and(
          eq(places.hidden, false),
          between(places.lat, lat - NEAR_DEGREES, lat + NEAR_DEGREES),
          between(places.lng, lng - NEAR_DEGREES, lng + NEAR_DEGREES),
        ),
      )
      // Close enough to a flat map here: the country is near the equator.
      .orderBy(
        sql`power(${places.lat} - ${lat}::float8, 2) + power(${places.lng} - ${lng}::float8, 2)`,
        asc(places.id),
      )
      .limit(1);
    return row ?? null;
  }

  /** One well-known part of town for each distance, to show what prices mean. */
  async examples(meters: readonly number[]) {
    const rows = await Promise.all(
      meters.map((target) =>
        this.db
          .select(FOUND)
          .from(places)
          .innerJoin(placeDistances, FROM_ACTIVE)
          .where(
            and(
              eq(places.hidden, false),
              eq(placeDistances.source, 'road'),
              sql`${places.kind} in ('area', 'town', 'transport')`,
              sql`${placeDistances.meters} between ${Math.round(target * 0.8)} and ${Math.round(target * 1.2)}`,
            ),
          )
          .orderBy(desc(places.importance), asc(places.id))
          .limit(1),
      ),
    );
    return rows.flat();
  }

  async list(query: ListPlacesQuery, key: string) {
    const where = and(
      key ? matches(key) : undefined,
      query.kind ? eq(places.kind, query.kind) : undefined,
      query.state === 'hidden' ? eq(places.hidden, true) : undefined,
      query.state === 'edited' ? eq(places.edited, true) : undefined,
    );
    const [items, [total]] = await Promise.all([
      this.db
        .select({
          place: places,
          meters: placeDistances.meters,
          source: placeDistances.source,
        })
        .from(places)
        .leftJoin(placeDistances, FROM_ACTIVE)
        .where(where)
        .orderBy(
          ...(key ? [desc(matchScore(key))] : []),
          desc(places.importance),
          sql`${placeDistances.meters} asc nulls last`,
          asc(places.id),
        )
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db
        .select({ count: sql<number>`count(*)::int` })
        .from(places)
        .where(where),
    ]);
    return { items, total: total!.count };
  }

  async get(id: string) {
    const [row] = await this.db
      .select({
        place: places,
        meters: placeDistances.meters,
        source: placeDistances.source,
      })
      .from(places)
      .leftJoin(placeDistances, FROM_ACTIVE)
      .where(eq(places.id, id));
    return row ?? null;
  }

  transaction<T>(run: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.db.transaction(run);
  }

  async lock(tx: Transaction, id: string) {
    const [row] = await tx
      .select()
      .from(places)
      .where(eq(places.id, id))
      .for('update');
    return row ?? null;
  }

  async insert(tx: Transaction, row: typeof places.$inferInsert) {
    const [created] = await tx.insert(places).values(row).returning();
    return created!;
  }

  async update(
    tx: Transaction,
    id: string,
    values: Partial<typeof places.$inferInsert>,
  ) {
    const [updated] = await tx
      .update(places)
      .set(values)
      .where(eq(places.id, id))
      .returning();
    return updated!;
  }

  /** After a place moved. The next calculation measures it again. */
  async forgetDistances(tx: Transaction, id: string) {
    await tx.delete(placeDistances).where(eq(placeDistances.placeId, id));
  }

  async remove(tx: Transaction, id: string) {
    await tx.delete(places).where(eq(places.id, id));
  }
}

/** A name or a word in it starts with the search, or most letters agree. */
function matches(key: string): SQL {
  return sql`(${places.searchText} like ${`%|${key}%`} or ${places.searchText} like ${`% ${key}%`} or ${key} <% ${places.searchText})`;
}

function matchScore(key: string): SQL<number> {
  return sql<number>`(case
    when ${places.searchText} like ${`%|${key}|%`} then 3
    when ${places.searchText} like ${`%|${key}%`} then 2
    when ${places.searchText} like ${`% ${key}%`} then 1.2
    else 0 end + word_similarity(${key}, ${places.searchText}))`;
}
