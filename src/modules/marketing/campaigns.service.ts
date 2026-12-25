import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, sql } from 'drizzle-orm';
import type { NodeRequest, NodeResponse } from '@nestjs/platform-node';
import { writeAudit } from '../../common/audit/write-audit.js';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import { isUniqueViolation } from '../../common/errors/postgres-error.js';
import { toMoney } from '../../common/money/etb.js';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import {
  campaignTouches,
  campaignVisits,
  campaigns,
  orderAttributions,
  orders,
} from '../../database/schema/index.js';
import { CartOwnerService } from '../cart/cart-owner.service.js';
import type { StaffWriteMeta } from '../orders/orders.types.js';
import type {
  CampaignVisitBody,
  PatchCampaignBody,
  UpsertCampaignBody,
} from './dto/campaign.body.js';

@Injectable()
export class CampaignsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly owners: CartOwnerService,
  ) {}

  async listAdmin() {
    const rows = await this.db.select().from(campaigns).orderBy(desc(campaigns.createdAt));
    const visits = await this.db
      .select({
        campaignId: campaignVisits.campaignId,
        visits: sql<number>`count(*)::int`,
      })
      .from(campaignVisits)
      .groupBy(campaignVisits.campaignId);
    const sales = await this.db
      .select({
        campaignId: orderAttributions.campaignId,
        orders: sql<number>`count(*)::int`,
        salesEtb: sql<string>`coalesce(sum(${orders.totalEtb}), 0)`,
      })
      .from(orderAttributions)
      .innerJoin(orders, eq(orders.id, orderAttributions.orderId))
      .where(and(eq(orders.paymentStatus, 'success'), sql`${orders.stage} <> 'cancelled'`))
      .groupBy(orderAttributions.campaignId);
    return {
      items: rows.map((row) => ({
        id: row.id,
        name: row.name,
        source: row.source,
        medium: row.medium,
        code: row.code,
        landing: row.landingPath,
        visits: visits.find((item) => item.campaignId === row.id)?.visits ?? 0,
        orders: sales.find((item) => item.campaignId === row.id)?.orders ?? 0,
        salesEtb: toMoney(sales.find((item) => item.campaignId === row.id)?.salesEtb ?? '0'),
        active: row.active,
      })),
    };
  }

  async create(body: UpsertCampaignBody, meta: StaffWriteMeta) {
    try {
      const [row] = await this.db.transaction(async (tx) => {
        const created = await tx
          .insert(campaigns)
          .values({
            name: body.name,
            source: body.source,
            medium: body.medium,
            code: body.code,
            landingPath: body.landing || '/market',
            active: body.active ?? true,
          })
          .returning();
        await writeAudit(tx, {
          staffUserId: meta.staffUserId,
          action: 'campaign.create',
          entity: 'campaign',
          entityId: created[0]!.id,
          after: created[0] as unknown as Record<string, unknown>,
          ip: meta.ip,
        });
        return created;
      });
      return { campaign: row };
    } catch (error) {
      throw uniqueOr(error);
    }
  }

  async patch(id: string, body: PatchCampaignBody, meta: StaffWriteMeta) {
    const existing = await this.require(id);
    try {
      const [row] = await this.db.transaction(async (tx) => {
        const updated = await tx
          .update(campaigns)
          .set({
            ...(body.name !== undefined ? { name: body.name } : {}),
            ...(body.source !== undefined ? { source: body.source } : {}),
            ...(body.medium !== undefined ? { medium: body.medium } : {}),
            ...(body.code !== undefined ? { code: body.code } : {}),
            ...(body.landing !== undefined ? { landingPath: body.landing } : {}),
            ...(body.active !== undefined ? { active: body.active } : {}),
            updatedAt: new Date(),
          })
          .where(eq(campaigns.id, id))
          .returning();
        await writeAudit(tx, {
          staffUserId: meta.staffUserId,
          action: 'campaign.update',
          entity: 'campaign',
          entityId: id,
          before: existing as unknown as Record<string, unknown>,
          after: (updated[0] ?? null) as unknown as Record<string, unknown> | null,
          ip: meta.ip,
        });
        return updated;
      });
      return { campaign: row };
    } catch (error) {
      throw uniqueOr(error);
    }
  }

  async remove(id: string, meta: StaffWriteMeta) {
    const existing = await this.require(id);
    await this.db.transaction(async (tx) => {
      await tx.delete(campaigns).where(eq(campaigns.id, id));
      await writeAudit(tx, {
        staffUserId: meta.staffUserId,
        action: 'campaign.delete',
        entity: 'campaign',
        entityId: id,
        before: existing as unknown as Record<string, unknown>,
        ip: meta.ip,
      });
    });
  }

  async visit(
    request: NodeRequest,
    response: NodeResponse,
    body: CampaignVisitBody,
  ) {
    const owner = await this.owners.resolve(request, response, { createGuest: true });
    const sessionKey =
      owner?.kind === 'customer'
        ? `customer:${owner.customerId}`
        : owner?.kind === 'guest'
          ? `guest:${owner.guestId}`
          : body.sessionKey ?? `anon:${Date.now()}`;
    const [campaign] = await this.db
      .select()
      .from(campaigns)
      .where(eq(campaigns.code, body.campaign))
      .limit(1);
    try {
      await this.db.insert(campaignVisits).values({
        campaignId: campaign?.id ?? null,
        sessionKey,
        customerId: owner?.kind === 'customer' ? owner.customerId : null,
        guestId: owner?.kind === 'guest' ? owner.guestId : null,
        landingUrl: body.landing ?? null,
        utmSource: body.source ?? null,
        utmMedium: body.medium ?? null,
        utmCampaign: body.campaign,
        utmContent: body.content ?? null,
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
    }
    await this.db
      .insert(campaignTouches)
      .values({
        sessionKey,
        customerId: owner?.kind === 'customer' ? owner.customerId : null,
        guestId: owner?.kind === 'guest' ? owner.guestId : null,
        campaignId: campaign?.id ?? null,
        utmSource: body.source ?? null,
        utmMedium: body.medium ?? null,
        utmCampaign: body.campaign,
        utmContent: body.content ?? null,
        landingUrl: body.landing ?? null,
      })
      .onConflictDoUpdate({
        target: campaignTouches.sessionKey,
        set: {
          campaignId: campaign?.id ?? null,
          utmSource: body.source ?? null,
          utmMedium: body.medium ?? null,
          utmCampaign: body.campaign,
          utmContent: body.content ?? null,
          landingUrl: body.landing ?? null,
          touchedAt: new Date(),
        },
      });
    return { recorded: true };
  }

  private async require(id: string) {
    const [row] = await this.db.select().from(campaigns).where(eq(campaigns.id, id)).limit(1);
    if (!row) {
      throw new AppError(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND, 'That campaign was not found.');
    }
    return row;
  }
}

function uniqueOr(error: unknown): never {
  if (isUniqueViolation(error)) {
    throw new AppError(ErrorCode.CONFLICT, HttpStatus.CONFLICT, 'That campaign code already exists.');
  }
  throw error;
}
