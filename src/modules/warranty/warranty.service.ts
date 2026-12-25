import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { desc, eq } from 'drizzle-orm';
import { writeAudit } from '../../common/audit/write-audit.js';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import { isUniqueViolation } from '../../common/errors/postgres-error.js';
import { normalizeEtPhone } from '../../common/phone/normalize-et-phone.js';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import { orders, warrantyLookups, warrantyUnits } from '../../database/schema/index.js';
import type { StaffWriteMeta } from '../orders/orders.types.js';
import type { PatchWarrantyBody, UpsertWarrantyBody } from './dto/warranty.body.js';

@Injectable()
export class WarrantyService {
  constructor(@Inject(DB) private readonly db: Database) {}

  async lookup(serial: string, ip: string | null) {
    const [row] = await this.db
      .select()
      .from(warrantyUnits)
      .where(eq(warrantyUnits.serial, serial))
      .limit(1);
    await this.db.insert(warrantyLookups).values({
      serial,
      found: Boolean(row),
      ip,
    });
    if (!row) {
      throw new AppError(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND, 'That serial was not found.');
    }
    return {
      serial: row.serial,
      productName: row.productName,
      orderNumber: row.orderNumber ?? '',
      startsOn: row.startsOn,
      endsOn: row.endsOn,
    };
  }

  async list() {
    const rows = await this.db
      .select()
      .from(warrantyUnits)
      .orderBy(desc(warrantyUnits.createdAt));
    return { items: rows.map(mapUnit) };
  }

  async create(body: UpsertWarrantyBody, meta: StaffWriteMeta) {
    const values = await this.valuesOf(body);
    try {
      const [row] = await this.db.transaction(async (tx) => {
        const created = await tx.insert(warrantyUnits).values(values).returning();
        await writeAudit(tx, {
          staffUserId: meta.staffUserId,
          action: 'warranty.create',
          entity: 'warranty',
          entityId: created[0]!.id,
          after: mapUnit(created[0]!),
          ip: meta.ip,
        });
        return created;
      });
      return { unit: mapUnit(row!) };
    } catch (error) {
      throw uniqueOr(error);
    }
  }

  async patch(id: string, body: PatchWarrantyBody, meta: StaffWriteMeta) {
    const existing = await this.require(id);
    const values = await this.valuesOf({
      serial: body.serial ?? existing.serial,
      orderNumber: body.orderNumber ?? existing.orderNumber ?? '',
      productName: body.productName ?? existing.productName,
      customerName: body.customerName ?? existing.customerName ?? '',
      phone: body.phone ?? existing.phone ?? '',
      startsOn: body.startsOn ?? existing.startsOn,
      endsOn: body.endsOn ?? existing.endsOn,
    });
    try {
      const [row] = await this.db.transaction(async (tx) => {
        const updated = await tx
          .update(warrantyUnits)
          .set({ ...values, updatedAt: new Date() })
          .where(eq(warrantyUnits.id, id))
          .returning();
        await writeAudit(tx, {
          staffUserId: meta.staffUserId,
          action: 'warranty.update',
          entity: 'warranty',
          entityId: id,
          before: mapUnit(existing),
          after: updated[0] ? mapUnit(updated[0]) : null,
          ip: meta.ip,
        });
        return updated;
      });
      return { unit: mapUnit(row!) };
    } catch (error) {
      throw uniqueOr(error);
    }
  }

  async remove(id: string, meta: StaffWriteMeta) {
    const existing = await this.require(id);
    await this.db.transaction(async (tx) => {
      await tx.delete(warrantyUnits).where(eq(warrantyUnits.id, id));
      await writeAudit(tx, {
        staffUserId: meta.staffUserId,
        action: 'warranty.delete',
        entity: 'warranty',
        entityId: id,
        before: mapUnit(existing),
        ip: meta.ip,
      });
    });
  }

  private async valuesOf(body: UpsertWarrantyBody) {
    let orderId: string | null = null;
    let customerName = body.customerName || null;
    let phone = body.phone ? normalizeEtPhone(body.phone) : null;
    if (body.orderNumber) {
      const [order] = await this.db
        .select()
        .from(orders)
        .where(eq(orders.orderNumber, body.orderNumber))
        .limit(1);
      if (!order) {
        throw new AppError(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND, 'That order was not found.');
      }
      orderId = order.id;
      customerName = customerName || order.customerName;
      phone = phone || order.phone;
    }
    return {
      serial: body.serial,
      orderId,
      orderNumber: body.orderNumber || null,
      productName: body.productName,
      customerName,
      phone,
      startsOn: body.startsOn,
      endsOn: body.endsOn,
    };
  }

  private async require(id: string) {
    const [row] = await this.db
      .select()
      .from(warrantyUnits)
      .where(eq(warrantyUnits.id, id))
      .limit(1);
    if (!row) {
      throw new AppError(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND, 'That serial was not found.');
    }
    return row;
  }
}

function mapUnit(row: typeof warrantyUnits.$inferSelect) {
  return {
    id: row.id,
    serial: row.serial,
    orderNumber: row.orderNumber ?? '',
    productName: row.productName,
    customerName: row.customerName ?? '',
    phone: row.phone ?? '',
    startsOn: row.startsOn,
    endsOn: row.endsOn,
  };
}

function uniqueOr(error: unknown): never {
  if (isUniqueViolation(error)) {
    throw new AppError(ErrorCode.CONFLICT, HttpStatus.CONFLICT, 'That serial is already registered.');
  }
  throw error;
}
