import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { writeAudit } from '../../common/audit/write-audit.js';
import { AppError } from '../../common/errors/app-error.js';
import { describeError } from '../../common/errors/describe-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import {
  deliveryOrigins,
  outboxEvents,
  placeDistances,
  places,
} from '../../database/schema/index.js';
import type { StaffWriteMeta } from '../orders/orders.types.js';
import type { LatLng } from './geo.js';
import { RoadDistanceClient } from './road-distance.client.js';

const REQUEST_TIMEOUT_MS = 3_000;

/** Where deliveries start: one point now, and maybe a new one in preparation. */
@Injectable()
export class OriginService {
  private readonly logger = new Logger(OriginService.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly roads: RoadDistanceClient,
  ) {}

  async status() {
    const origins = await this.db.select().from(deliveryOrigins);
    const active = origins.find((origin) => origin.status === 'active');
    const next = origins.find((origin) => origin.status === 'calculating');
    return {
      active: active ? mapOrigin(active) : null,
      next: next
        ? {
            ...mapOrigin(next),
            measured: await this.db.$count(
              placeDistances,
              eq(placeDistances.originId, next.id),
            ),
            total: await this.db.$count(places),
            error: next.lastError,
          }
        : null,
    };
  }

  async change(body: { name: string } & LatLng, meta: StaffWriteMeta) {
    const { active, next } = await this.status();
    const samePoint = active?.lat === body.lat && active.lng === body.lng;
    if (!samePoint) await this.requireRoad(body);
    await this.db.transaction(async (tx) => {
      // One change at a time. It also makes a second one wait for the first.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext('delivery-origin'))`,
      );
      await tx
        .delete(deliveryOrigins)
        .where(eq(deliveryOrigins.status, 'calculating'));
      if (samePoint) {
        await tx
          .update(deliveryOrigins)
          .set({ name: body.name })
          .where(eq(deliveryOrigins.status, 'active'));
      } else {
        const [created] = await tx
          .insert(deliveryOrigins)
          .values({
            name: body.name,
            lat: body.lat,
            lng: body.lng,
            createdBy: meta.staffUserId,
          })
          .returning({ id: deliveryOrigins.id });
        await tx.insert(outboxEvents).values({
          topic: 'delivery-origin.changed',
          payload: { originId: created!.id },
        });
      }
      await writeAudit(tx, {
        staffUserId: meta.staffUserId,
        action: 'delivery-origin.change',
        entity: 'delivery_origin',
        entityId: null,
        before: { active, next },
        after: { name: body.name, lat: body.lat, lng: body.lng },
        ip: meta.ip,
      });
    });
    return this.status();
  }

  private async requireRoad(point: LatLng): Promise<void> {
    let near: boolean;
    try {
      near = await this.roads.isNearRoad(point, REQUEST_TIMEOUT_MS);
    } catch (error) {
      this.logger.warn(`Road check failed: ${describeError(error)}`);
      throw new AppError(
        ErrorCode.SERVICE_UNAVAILABLE,
        HttpStatus.SERVICE_UNAVAILABLE,
        'The distance calculator is not running. Try again in a few minutes.',
      );
    }
    if (!near) {
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        HttpStatus.BAD_REQUEST,
        'There is no known road near that point. The loaded roads cover about 150 km around Addis Ababa.',
      );
    }
  }
}

function mapOrigin(row: typeof deliveryOrigins.$inferSelect) {
  return { name: row.name, lat: row.lat, lng: row.lng };
}
