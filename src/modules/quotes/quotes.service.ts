import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { desc, eq } from 'drizzle-orm';
import { writeAudit } from '../../common/audit/write-audit.js';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import { toMoney } from '../../common/money/etb.js';
import { normalizeEtPhone } from '../../common/phone/normalize-et-phone.js';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import { quoteEvents, quoteRequests } from '../../database/schema/index.js';
import type { StaffWriteMeta } from '../orders/orders.types.js';
import type { CreateQuoteBody, PatchQuoteBody } from './dto/quote.body.js';

@Injectable()
export class QuotesService {
  constructor(@Inject(DB) private readonly db: Database) {}

  async create(body: CreateQuoteBody, customerId: string | null) {
    const phone = normalizeEtPhone(body.phone);
    if (!phone) {
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        HttpStatus.BAD_REQUEST,
        'Use an Ethiopian mobile, for example 0911234567.',
      );
    }
    const [row] = await this.db.transaction(async (tx) => {
      const created = await tx
        .insert(quoteRequests)
        .values({
          company: body.company || null,
          contactName: body.contactName,
          phone,
          email: body.email || null,
          need: body.need,
          customerId,
        })
        .returning();
      await tx.insert(quoteEvents).values({
        quoteId: created[0]!.id,
        type: 'created',
        detail: body.need,
      });
      return created;
    });
    return { quote: mapQuote(row!) };
  }

  async list() {
    const rows = await this.db
      .select()
      .from(quoteRequests)
      .orderBy(desc(quoteRequests.createdAt));
    return { items: rows.map(mapQuote) };
  }

  async patch(id: string, body: PatchQuoteBody, meta: StaffWriteMeta) {
    const existing = await this.require(id);
    const [row] = await this.db.transaction(async (tx) => {
      const updated = await tx
        .update(quoteRequests)
        .set({
          ...(body.status !== undefined ? { status: body.status } : {}),
          ...(body.note !== undefined ? { internalNote: body.note } : {}),
          ...(body.quotedTotalEtb !== undefined
            ? { quotedTotalEtb: toMoney(body.quotedTotalEtb) }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(quoteRequests.id, id))
        .returning();
      if (body.status && body.status !== existing.status) {
        const type =
          body.status === 'quoted' ||
          body.status === 'accepted' ||
          body.status === 'closed'
            ? body.status
            : 'note';
        await tx.insert(quoteEvents).values({
          quoteId: id,
          type,
          detail: body.note ?? body.status,
          staffUserId: meta.staffUserId,
        });
      } else if (body.note) {
        await tx.insert(quoteEvents).values({
          quoteId: id,
          type: 'note',
          detail: body.note,
          staffUserId: meta.staffUserId,
        });
      }
      await writeAudit(tx, {
        staffUserId: meta.staffUserId,
        action: 'quote.update',
        entity: 'quote',
        entityId: id,
        before: mapQuote(existing),
        after: updated[0] ? mapQuote(updated[0]) : null,
        ip: meta.ip,
      });
      return updated;
    });
    return { quote: mapQuote(row!) };
  }

  private async require(id: string) {
    const [row] = await this.db
      .select()
      .from(quoteRequests)
      .where(eq(quoteRequests.id, id))
      .limit(1);
    if (!row) {
      throw new AppError(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND, 'That quote was not found.');
    }
    return row;
  }
}

function mapQuote(row: typeof quoteRequests.$inferSelect) {
  return {
    id: row.id,
    company: row.company ?? '',
    contactName: row.contactName,
    phone: row.phone,
    email: row.email ?? '',
    need: row.need,
    status: row.status,
    note: row.internalNote ?? '',
    quotedTotalEtb: row.quotedTotalEtb ? toMoney(row.quotedTotalEtb) : null,
    createdAt: row.createdAt.toISOString(),
  };
}
