import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { desc, eq } from 'drizzle-orm';
import { writeAudit } from '../../common/audit/write-audit.js';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import { isUniqueViolation } from '../../common/errors/postgres-error.js';
import { toMoney } from '../../common/money/etb.js';
import type { Database } from '../../database/database.client.js';
import { discountCodes, discountRedemptions, orders } from '../../database/schema/index.js';
import { DB } from '../../database/database.tokens.js';
import type { StaffWriteMeta } from '../orders/orders.types.js';
import type { PatchDiscountBody, UpsertDiscountBody } from './dto/upsert-discount.body.js';

@Injectable()
export class DiscountsAdminService {
  constructor(@Inject(DB) private readonly db: Database) {}

  async list() {
    const rows = await this.db
      .select()
      .from(discountCodes)
      .orderBy(desc(discountCodes.createdAt));
    return { items: rows.map(mapDiscount) };
  }

  async listRedemptions(id: string) {
    const rows = await this.db
      .select({
        id: discountRedemptions.id,
        orderNumber: orders.orderNumber,
        phone: discountRedemptions.phone,
        amountEtb: discountRedemptions.amountEtb,
        createdAt: discountRedemptions.createdAt,
      })
      .from(discountRedemptions)
      .innerJoin(orders, eq(orders.id, discountRedemptions.orderId))
      .where(eq(discountRedemptions.discountId, id))
      .orderBy(desc(discountRedemptions.createdAt));
    return {
      items: rows.map((row) => ({
        id: row.id,
        orderNumber: row.orderNumber,
        phone: row.phone,
        amountEtb: toMoney(row.amountEtb),
        createdAt: row.createdAt.toISOString(),
      })),
    };
  }

  async create(body: UpsertDiscountBody, meta: StaffWriteMeta) {
    try {
      const [row] = await this.db.transaction(async (tx) => {
        const created = await tx
          .insert(discountCodes)
          .values(valuesOf(body))
          .returning();
        await writeAudit(tx, {
          staffUserId: meta.staffUserId,
          action: 'discount.create',
          entity: 'discount',
          entityId: created[0]!.id,
          after: mapDiscount(created[0]!),
          ip: meta.ip,
        });
        return created;
      });
      return { discount: mapDiscount(row!) };
    } catch (error) {
      throw uniqueOr(error);
    }
  }

  async patch(id: string, body: PatchDiscountBody, meta: StaffWriteMeta) {
    const existing = await this.require(id);
    try {
      const [row] = await this.db.transaction(async (tx) => {
        const updated = await tx
          .update(discountCodes)
          .set({ ...patchValues(body), updatedAt: new Date() })
          .where(eq(discountCodes.id, id))
          .returning();
        await writeAudit(tx, {
          staffUserId: meta.staffUserId,
          action: 'discount.update',
          entity: 'discount',
          entityId: id,
          before: mapDiscount(existing),
          after: updated[0] ? mapDiscount(updated[0]) : null,
          ip: meta.ip,
        });
        return updated;
      });
      return { discount: mapDiscount(row!) };
    } catch (error) {
      throw uniqueOr(error);
    }
  }

  async remove(id: string, meta: StaffWriteMeta) {
    const existing = await this.require(id);
    await this.db.transaction(async (tx) => {
      await tx.delete(discountCodes).where(eq(discountCodes.id, id));
      await writeAudit(tx, {
        staffUserId: meta.staffUserId,
        action: 'discount.delete',
        entity: 'discount',
        entityId: id,
        before: mapDiscount(existing),
        ip: meta.ip,
      });
    });
  }

  private async require(id: string) {
    const [row] = await this.db
      .select()
      .from(discountCodes)
      .where(eq(discountCodes.id, id))
      .limit(1);
    if (!row) {
      throw new AppError(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND, 'That code was not found.');
    }
    return row;
  }
}

function valuesOf(body: UpsertDiscountBody) {
  return {
    code: body.code.trim().toUpperCase(),
    kind: body.kind,
    value: toMoney(body.value),
    minOrderEtb: toMoney(body.minOrderEtb ?? '0'),
    usageLimit: body.usageLimit ?? 0,
    startsOn: body.startsOn || null,
    endsOn: body.endsOn || null,
    active: body.active ?? true,
  };
}

function patchValues(body: PatchDiscountBody) {
  return {
    ...(body.code !== undefined ? { code: body.code.trim().toUpperCase() } : {}),
    ...(body.kind !== undefined ? { kind: body.kind } : {}),
    ...(body.value !== undefined ? { value: toMoney(body.value) } : {}),
    ...(body.minOrderEtb !== undefined ? { minOrderEtb: toMoney(body.minOrderEtb) } : {}),
    ...(body.usageLimit !== undefined ? { usageLimit: body.usageLimit } : {}),
    ...(body.startsOn !== undefined ? { startsOn: body.startsOn || null } : {}),
    ...(body.endsOn !== undefined ? { endsOn: body.endsOn || null } : {}),
    ...(body.active !== undefined ? { active: body.active } : {}),
  };
}

function mapDiscount(row: typeof discountCodes.$inferSelect) {
  return {
    id: row.id,
    code: row.code,
    kind: row.kind,
    value: row.value,
    minOrderEtb: row.minOrderEtb,
    usageLimit: row.usageLimit,
    used: row.usedCount,
    startsOn: row.startsOn ?? '',
    endsOn: row.endsOn ?? '',
    active: row.active,
  };
}

function uniqueOr(error: unknown): never {
  if (isUniqueViolation(error)) {
    throw new AppError(ErrorCode.CONFLICT, HttpStatus.CONFLICT, 'That code already exists.');
  }
  throw error;
}
