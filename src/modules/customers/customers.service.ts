import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { desc, eq, ilike, or, sql } from 'drizzle-orm';
import { writeAudit } from '../../common/audit/write-audit.js';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import { toMoney } from '../../common/money/etb.js';
import { normalizeEtPhone } from '../../common/phone/normalize-et-phone.js';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import {
  customerTags,
  customers,
  orders,
} from '../../database/schema/index.js';
import type { StaffWriteMeta } from '../orders/orders.types.js';
import { StockHoldService } from '../stock-holds/stock-hold.service.js';
import type { PatchCustomerBody } from './dto/patch-customer.body.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class CustomersService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly holds: StockHoldService,
  ) {}

  async list(q?: string) {
    const needle = q?.trim();
    const rows = await this.db
      .select()
      .from(customers)
      .where(
        needle
          ? or(
              ilike(customers.fullName, `%${needle}%`),
              ilike(customers.phone, `%${needle}%`),
              ilike(customers.email, `%${needle}%`),
            )
          : undefined,
      )
      .orderBy(desc(customers.lastOrderAt), desc(customers.createdAt));
    const tags = await this.db.select().from(customerTags);
    const paid = await this.db
      .select({
        customerId: orders.customerId,
        phone: orders.phone,
        orderCount: sql<number>`count(*)::int`,
        spentEtb: sql<string>`coalesce(sum(${orders.totalEtb}), 0)`,
      })
      .from(orders)
      .where(eq(orders.paymentStatus, 'success'))
      .groupBy(orders.customerId, orders.phone);
    return {
      items: rows.map((row) => {
        const stats = paid.find(
          (item) => item.customerId === row.id || item.phone === row.phone,
        );
        return {
          id: row.id,
          key: digits(row.phone) || row.id,
          name: row.fullName,
          phone: row.phone ?? '',
          email: row.email ?? '',
          blocked: row.blocked,
          note: row.note ?? '',
          tags: tags.filter((tag) => tag.customerId === row.id).map((tag) => tag.tag),
          lastOrderAt: row.lastOrderAt?.toISOString() ?? null,
          lastZoneName: row.lastZoneName ?? '',
          orderCount: stats?.orderCount ?? 0,
          spentEtb: toMoney(stats?.spentEtb ?? '0'),
        };
      }),
    };
  }

  async get(idOrKey: string) {
    const customer = await this.require(idOrKey);
    const tags = await this.db
      .select()
      .from(customerTags)
      .where(eq(customerTags.customerId, customer.id));
    const orderRows = await this.db
      .select()
      .from(orders)
      .where(
        customer.phone
          ? or(eq(orders.customerId, customer.id), eq(orders.phone, customer.phone))
          : eq(orders.customerId, customer.id),
      )
      .orderBy(desc(orders.placedAt));
    return {
      customer: {
        id: customer.id,
        key: digits(customer.phone) || customer.id,
        name: customer.fullName,
        phone: customer.phone ?? '',
        email: customer.email ?? '',
        blocked: customer.blocked,
        blockedReason: customer.blockedReason ?? '',
        note: customer.note ?? '',
        tags: tags.map((tag) => tag.tag),
        lastOrderAt: customer.lastOrderAt?.toISOString() ?? null,
        lastZoneName: customer.lastZoneName ?? '',
      },
      orders: orderRows.map((row) => ({
        orderNumber: row.orderNumber,
        createdAt: row.placedAt.toISOString(),
        totalEtb: toMoney(row.totalEtb),
        stage: row.stage,
        paymentStatus: row.paymentStatus,
        paymentMethod: row.paymentMethod,
      })),
    };
  }

  async patch(idOrKey: string, body: PatchCustomerBody, meta: StaffWriteMeta) {
    const existing = await this.require(idOrKey);
    await this.db.transaction(async (tx) => {
      await tx
        .update(customers)
        .set({
          ...(body.note !== undefined ? { note: body.note } : {}),
          ...(body.blocked !== undefined
            ? {
                blocked: body.blocked,
                blockedReason: body.blocked
                  ? (body.blockedReason ?? existing.blockedReason)
                  : null,
              }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(customers.id, existing.id));
      if (body.tags) {
        await tx.delete(customerTags).where(eq(customerTags.customerId, existing.id));
        if (body.tags.length > 0) {
          await tx.insert(customerTags).values(
            body.tags.map((tag) => ({ customerId: existing.id, tag })),
          );
        }
      }
      await writeAudit(tx, {
        staffUserId: meta.staffUserId,
        action: body.blocked !== undefined ? 'customer.block' : 'customer.update',
        entity: 'customer',
        entityId: existing.id,
        before: {
          blocked: existing.blocked,
          note: existing.note,
        },
        after: {
          blocked: body.blocked ?? existing.blocked,
          note: body.note ?? existing.note,
          tags: body.tags,
        },
        ip: meta.ip,
      });
    });
    // A blocked customer cannot order, so nothing is kept for them.
    if (body.blocked) await this.holds.release(existing.id, meta);
    return this.get(existing.id);
  }

  private async require(idOrKey: string) {
    if (UUID.test(idOrKey)) {
      const [row] = await this.db
        .select()
        .from(customers)
        .where(eq(customers.id, idOrKey))
        .limit(1);
      if (row) return row;
    }
    const phone = phoneFromKey(idOrKey);
    if (phone) {
      const [row] = await this.db
        .select()
        .from(customers)
        .where(eq(customers.phone, phone))
        .limit(1);
      if (row) return row;
      const [fromOrder] = await this.db
        .select()
        .from(orders)
        .where(eq(orders.phone, phone))
        .limit(1);
      if (fromOrder?.customerId) {
        const [row] = await this.db
          .select()
          .from(customers)
          .where(eq(customers.id, fromOrder.customerId))
          .limit(1);
        if (row) return row;
      }
    }
    throw new AppError(
      ErrorCode.NOT_FOUND,
      HttpStatus.NOT_FOUND,
      'That customer was not found.',
    );
  }
}

function digits(phone: string | null) {
  return (phone ?? '').replace(/\D/g, '');
}

function phoneFromKey(key: string): string | null {
  const normalized = normalizeEtPhone(key);
  if (normalized) return normalized;
  if (/^\d{12}$/.test(key) && key.startsWith('251')) {
    return `+${key}`;
  }
  if (/^\d{9,12}$/.test(key)) return normalizeEtPhone(key);
  return null;
}
