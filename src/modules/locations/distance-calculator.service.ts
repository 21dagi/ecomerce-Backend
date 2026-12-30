import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { describeError } from '../../common/errors/describe-error.js';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import {
  deliveryOrigins,
  placeDistances,
  places,
} from '../../database/schema/index.js';
import { type LatLng, straightMeters } from './geo.js';
import { PlacesCache } from './places.cache.js';
import { RoadDistanceClient } from './road-distance.client.js';

type Origin = typeof deliveryOrigins.$inferSelect;

const BATCH = 1_000;
/** The loaded roads end about here. Beyond it nobody delivers anyway. */
const ROADS_REACH_METERS = 150_000;
/** Staff wait for this one. */
const REQUEST_TIMEOUT_MS = 3_000;
/** A customer waits for this one, so it gives up sooner. */
const CUSTOMER_TIMEOUT_MS = 3_000;

/**
 * Measures the way from the store to every place, once. A new starting point
 * takes over only when all its distances are known, so prices never mix.
 */
@Injectable()
export class DistanceCalculatorService {
  private readonly logger = new Logger(DistanceCalculatorService.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly roads: RoadDistanceClient,
    private readonly cache: PlacesCache,
  ) {}

  /** Run by the worker every minute. Usually there is nothing to do. */
  async run(): Promise<void> {
    const origins = await this.db.select().from(deliveryOrigins);
    for (const origin of origins) {
      try {
        const measured = await this.fill(origin);
        if (origin.status === 'calculating') await this.activate(origin);
        else if (measured > 0) await this.cache.invalidate();
      } catch (error) {
        const reason = describeError(error);
        this.logger.warn(`Distances from ${origin.name} wait: ${reason}`);
        await this.db
          .update(deliveryOrigins)
          .set({ lastError: reason.slice(0, 300) })
          .where(eq(deliveryOrigins.id, origin.id));
      }
    }
  }

  /** Measures places that were just added or moved. */
  async fillActive(): Promise<void> {
    const [origin] = await this.db
      .select()
      .from(deliveryOrigins)
      .where(eq(deliveryOrigins.status, 'active'));
    if (origin) await this.fill(origin, REQUEST_TIMEOUT_MS);
  }

  /**
   * How far one point is, while a customer waits. Null: there is no starting
   * point yet. When roads cannot be asked it is a guess from the straight line.
   */
  async measurePoint(point: LatLng): Promise<{
    meters: number;
    source: 'road' | 'straight';
    guessed: boolean;
  } | null> {
    const [origin] = await this.db
      .select()
      .from(deliveryOrigins)
      .where(eq(deliveryOrigins.status, 'active'));
    if (!origin) return null;
    try {
      const [found] = await this.measure(
        origin,
        [{ id: '', ...point }],
        CUSTOMER_TIMEOUT_MS,
      );
      return { meters: found!.meters, source: found!.source, guessed: false };
    } catch (error) {
      this.logger.warn(`A point was not measured: ${describeError(error)}`);
      return {
        meters: straightMeters(origin, point),
        source: 'straight',
        guessed: true,
      };
    }
  }

  private async fill(origin: Origin, timeoutMs?: number): Promise<number> {
    let measured = 0;
    for (;;) {
      const missing = await this.db
        .select({ id: places.id, lat: places.lat, lng: places.lng })
        .from(places)
        .leftJoin(
          placeDistances,
          and(
            eq(placeDistances.placeId, places.id),
            eq(placeDistances.originId, origin.id),
          ),
        )
        .where(isNull(placeDistances.placeId))
        .limit(BATCH);
      if (missing.length === 0) return measured;
      const distances = await this.measure(origin, missing, timeoutMs);
      // Only where the place is still at that point: staff may have moved it.
      await this.db.execute(sql`
        insert into place_distances (origin_id, place_id, meters, source)
        select ${origin.id}::uuid, p.id, d.meters, d.source::distance_source
        from jsonb_to_recordset(${JSON.stringify(distances)}::jsonb)
          as d(id uuid, lat float8, lng float8, meters int, source text)
        join places p on p.id = d.id and p.lat = d.lat and p.lng = d.lng
        on conflict do nothing
      `);
      measured += missing.length;
    }
  }

  private async measure(
    origin: LatLng,
    batch: { id: string; lat: number; lng: number }[],
    timeoutMs?: number,
  ) {
    const straight = batch.map((place) => ({
      ...place,
      meters: straightMeters(origin, place),
      source: 'straight' as 'road' | 'straight',
    }));
    const near = straight.filter((d) => d.meters <= ROADS_REACH_METERS);
    if (near.length === 0) return straight;
    const roads = await this.roads.distances(origin, near, timeoutMs);
    near.forEach((distance, index) => {
      const meters = roads[index] ?? null;
      if (meters === null) return;
      distance.meters = meters;
      distance.source = 'road';
    });
    return straight;
  }

  private async activate(origin: Origin): Promise<void> {
    await this.db.transaction(async (tx) => {
      // Gone when staff chose yet another starting point meanwhile.
      const [waiting] = await tx
        .select({ id: deliveryOrigins.id })
        .from(deliveryOrigins)
        .where(eq(deliveryOrigins.id, origin.id))
        .for('update');
      if (!waiting) return;
      await tx
        .delete(deliveryOrigins)
        .where(eq(deliveryOrigins.status, 'active'));
      await tx
        .update(deliveryOrigins)
        .set({ status: 'active', lastError: null })
        .where(eq(deliveryOrigins.id, origin.id));
    });
    await this.cache.invalidate();
    this.logger.log(`Deliveries now start at ${origin.name}`);
  }
}
