import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, sql, type SQL } from 'drizzle-orm';
import { writeAudit } from '../../common/audit/write-audit.js';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import {
  customerFeedback,
  customers,
  staffUsers,
} from '../../database/schema/index.js';
import type { StaffWriteMeta } from '../orders/orders.types.js';
import type { PatchFeedbackBody } from './dto/feedback.body.js';
import type { ListFeedbackQuery } from './dto/list-feedback.query.js';

@Injectable()
export class FeedbackRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async insert(row: typeof customerFeedback.$inferInsert): Promise<void> {
    await this.db.insert(customerFeedback).values(row);
  }

  async find(id: string) {
    const [row] = await this.select().where(eq(customerFeedback.id, id));
    return row ?? null;
  }

  async list(query: ListFeedbackQuery) {
    const matching = and(
      query.topic ? eq(customerFeedback.topic, query.topic) : undefined,
      query.rating ? eq(customerFeedback.rating, query.rating) : undefined,
      query.q ? matches(query.q) : undefined,
    );
    const [items, [totals]] = await Promise.all([
      this.select()
        .where(
          and(
            matching,
            query.status
              ? eq(customerFeedback.status, query.status)
              : undefined,
          ),
        )
        .orderBy(desc(customerFeedback.createdAt), desc(customerFeedback.id))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db
        .select({
          all: sql<number>`count(*)::int`,
          new: countOf('new'),
          in_progress: countOf('in_progress'),
          resolved: countOf('resolved'),
          average: sql<
            number | null
          >`round(avg(${customerFeedback.rating}), 1)::float8`,
        })
        .from(customerFeedback)
        .leftJoin(customers, eq(customers.id, customerFeedback.customerId))
        .where(matching),
    ]);
    const { average, ...counts } = totals!;
    return { items, counts, average };
  }

  /** False when the feedback does not exist. */
  async update(
    id: string,
    body: PatchFeedbackBody,
    meta: StaffWriteMeta,
  ): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const [before] = await tx
        .select()
        .from(customerFeedback)
        .where(eq(customerFeedback.id, id))
        .for('update');
      if (!before) return false;
      const status = body.status ?? before.status;
      const staffNote =
        body.note === undefined ? before.staffNote : body.note || null;
      if (status === before.status && staffNote === before.staffNote) {
        return true;
      }
      const now = new Date();
      await tx
        .update(customerFeedback)
        .set({
          status,
          staffNote,
          resolvedAt: status === 'resolved' ? (before.resolvedAt ?? now) : null,
          handledBy: meta.staffUserId,
          updatedAt: now,
        })
        .where(eq(customerFeedback.id, id));
      await writeAudit(tx, {
        staffUserId: meta.staffUserId,
        action: 'feedback.update',
        entity: 'feedback',
        entityId: id,
        before: { status: before.status, note: before.staffNote },
        after: { status, note: staffNote },
        ip: meta.ip,
      });
      return true;
    });
  }

  private select() {
    return this.db
      .select({
        feedback: customerFeedback,
        customer: {
          id: customers.id,
          name: customers.fullName,
          phone: customers.phone,
          email: customers.email,
        },
        handledBy: staffUsers.fullName,
      })
      .from(customerFeedback)
      .leftJoin(customers, eq(customers.id, customerFeedback.customerId))
      .leftJoin(staffUsers, eq(staffUsers.id, customerFeedback.handledBy))
      .$dynamic();
  }
}

export type FeedbackRow = NonNullable<
  Awaited<ReturnType<FeedbackRepository['find']>>
>;

function countOf(status: (typeof customerFeedback.$inferSelect)['status']) {
  return sql<number>`(count(*) filter (where ${customerFeedback.status} = ${status}))::int`;
}

/** Words in the message, the customer's name, or a phone in any common form. */
function matches(q: string): SQL {
  const text = containing(q);
  const digits = q.replace(/\D/g, '').replace(/^(251|0)/, '');
  const phone =
    digits.length >= 3
      ? sql` or ${customerFeedback.phone} like ${containing(digits)} or ${customers.phone} like ${containing(digits)}`
      : sql``;
  return sql`(${customerFeedback.message} ilike ${text} or ${customers.fullName} ilike ${text}${phone})`;
}

function containing(value: string): string {
  return `%${value.replace(/[\\%_]/g, '\\$&')}%`;
}
