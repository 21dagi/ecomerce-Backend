import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { asc, eq, sql } from 'drizzle-orm';
import { writeAudit } from '../../common/audit/write-audit.js';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import { isUniqueViolation } from '../../common/errors/postgres-error.js';
import { toMoney } from '../../common/money/etb.js';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import { deliveryZones, orders } from '../../database/schema/index.js';
import type { StaffWriteMeta } from '../orders/orders.types.js';
import { DeliveryCache } from './delivery.cache.js';
import type { PatchZoneBody, UpsertZoneBody } from './dto/upsert-zone.body.js';

@Injectable()
export class ZonesAdminService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly cache: DeliveryCache,
  ) {}

  async list() {
    const rows = await this.db
      .select()
      .from(deliveryZones)
      .orderBy(asc(deliveryZones.sortOrder), asc(deliveryZones.name));
    return { items: rows.map(mapZone) };
  }

  async create(body: UpsertZoneBody, meta: StaffWriteMeta) {
    try {
      const [row] = await this.db.transaction(async (tx) => {
        const created = await tx
          .insert(deliveryZones)
          .values({
            name: body.name,
            region: body.region?.trim() || 'Addis Ababa',
            feeEtb: toMoney(body.feeEtb),
            estimatedDays: body.estimatedDays ?? 1,
            codAllowed: body.codAllowed ?? false,
            isPickup: body.isPickup ?? false,
            active: body.active ?? true,
          })
          .returning();
        await writeAudit(tx, {
          staffUserId: meta.staffUserId,
          action: 'zone.create',
          entity: 'delivery_zone',
          entityId: created[0]!.id,
          after: mapZone(created[0]!),
          ip: meta.ip,
        });
        return created;
      });
      await this.cache.invalidate();
      return { zone: mapZone(row!) };
    } catch (error) {
      throw uniqueOr(error);
    }
  }

  async patch(id: string, body: PatchZoneBody, meta: StaffWriteMeta) {
    const existing = await this.require(id);
    try {
      const [row] = await this.db.transaction(async (tx) => {
        const updated = await tx
          .update(deliveryZones)
          .set({
            ...(body.name !== undefined ? { name: body.name } : {}),
            ...(body.region !== undefined ? { region: body.region } : {}),
            ...(body.feeEtb !== undefined ? { feeEtb: toMoney(body.feeEtb) } : {}),
            ...(body.estimatedDays !== undefined
              ? { estimatedDays: body.estimatedDays }
              : {}),
            ...(body.codAllowed !== undefined ? { codAllowed: body.codAllowed } : {}),
            ...(body.isPickup !== undefined ? { isPickup: body.isPickup } : {}),
            ...(body.active !== undefined ? { active: body.active } : {}),
            updatedAt: new Date(),
          })
          .where(eq(deliveryZones.id, id))
          .returning();
        await writeAudit(tx, {
          staffUserId: meta.staffUserId,
          action: 'zone.update',
          entity: 'delivery_zone',
          entityId: id,
          before: mapZone(existing),
          after: updated[0] ? mapZone(updated[0]) : null,
          ip: meta.ip,
        });
        return updated;
      });
      await this.cache.invalidate();
      return { zone: mapZone(row!) };
    } catch (error) {
      throw uniqueOr(error);
    }
  }

  async remove(id: string, meta: StaffWriteMeta) {
    const existing = await this.require(id);
    const [used] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(orders)
      .where(eq(orders.zoneId, id));
    await this.db.transaction(async (tx) => {
      if ((used?.count ?? 0) > 0) {
        await tx
          .update(deliveryZones)
          .set({ active: false, updatedAt: new Date() })
          .where(eq(deliveryZones.id, id));
      } else {
        await tx.delete(deliveryZones).where(eq(deliveryZones.id, id));
      }
      await writeAudit(tx, {
        staffUserId: meta.staffUserId,
        action: 'zone.delete',
        entity: 'delivery_zone',
        entityId: id,
        before: mapZone(existing),
        after: (used?.count ?? 0) > 0 ? { active: false } : null,
        ip: meta.ip,
      });
    });
    await this.cache.invalidate();
  }

  private async require(id: string) {
    const [row] = await this.db
      .select()
      .from(deliveryZones)
      .where(eq(deliveryZones.id, id))
      .limit(1);
    if (!row) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'That delivery zone was not found.',
      );
    }
    return row;
  }
}

function mapZone(row: typeof deliveryZones.$inferSelect) {
  return {
    id: row.id,
    name: row.name,
    region: row.region,
    feeEtb: toMoney(row.feeEtb),
    estimatedDays: row.estimatedDays,
    codAllowed: row.codAllowed,
    isPickup: row.isPickup,
    active: row.active,
  };
}

function uniqueOr(error: unknown): never {
  if (isUniqueViolation(error)) {
    throw new AppError(
      ErrorCode.CONFLICT,
      HttpStatus.CONFLICT,
      'That zone name is already used in this region.',
    );
  }
  throw error;
}
