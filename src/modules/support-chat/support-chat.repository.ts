import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  desc,
  eq,
  ilike,
  isNotNull,
  isNull,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import type { Database, Transaction } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import {
  auditLogs,
  customers,
  orders,
  supportChatMessages,
  supportChatThreads,
} from '../../database/schema/index.js';
import type { SupportChatListQuery } from './dto/support-chat.body.js';

/** Newest messages sent to the screen. */
const MESSAGE_LIMIT = 300;
const THREAD_LIMIT = 200;

export type Side = 'customer' | 'staff';

/** Messages from the customer that no staff member has seen. */
const unreadByStaff = sql`m.sender = 'customer' and (
  ${supportChatThreads.staffReadAt} is null or m.created_at > ${supportChatThreads.staffReadAt}
)`;

@Injectable()
export class SupportChatRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  transaction<T>(work: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.db.transaction(work);
  }

  async findById(id: string) {
    const [row] = await this.db
      .select()
      .from(supportChatThreads)
      .where(eq(supportChatThreads.id, id))
      .limit(1);
    return row ?? null;
  }

  async findByCustomer(customerId: string) {
    const [row] = await this.db
      .select()
      .from(supportChatThreads)
      .where(eq(supportChatThreads.customerId, customerId))
      .limit(1);
    return row ?? null;
  }

  /** Gives a chat started before sign-in was required to its customer. */
  async adoptGuestThread(threadId: string, customerId: string) {
    const name = await this.customerName(this.db, customerId);
    await this.db
      .update(supportChatThreads)
      .set({ customerId, displayName: name, updatedAt: new Date() })
      .where(
        and(
          eq(supportChatThreads.id, threadId),
          isNull(supportChatThreads.customerId),
          sql`not exists (select 1 from support_chat_threads t where t.customer_id = ${customerId})`,
        ),
      );
  }

  /** One chat per customer, even when two tabs send the first message at once. */
  async ensureThread(tx: Transaction, customerId: string) {
    await tx
      .insert(supportChatThreads)
      .values({
        customerId,
        displayName: await this.customerName(tx, customerId),
      })
      .onConflictDoNothing();
    const [row] = await tx
      .select()
      .from(supportChatThreads)
      .where(eq(supportChatThreads.customerId, customerId))
      .for('update');
    return row!;
  }

  async lock(tx: Transaction, id: string) {
    const [row] = await tx
      .select()
      .from(supportChatThreads)
      .where(eq(supportChatThreads.id, id))
      .for('update');
    return row ?? null;
  }

  /**
   * Call with the thread locked. The time is taken after the lock, so messages
   * are dated in the order they become visible and none is skipped as read.
   */
  async insertMessage(
    tx: Transaction,
    threadId: string,
    sender: Side,
    body: string,
    staffUserId: string | null,
  ) {
    const [message] = await tx
      .insert(supportChatMessages)
      .values({
        threadId,
        sender,
        body,
        staffUserId,
        createdAt: sql`clock_timestamp()`,
      })
      .returning({ id: supportChatMessages.id });
    const at = sql`(select created_at from support_chat_messages where id = ${message!.id})`;
    await tx
      .update(supportChatThreads)
      .set({
        lastMessageAt: at,
        updatedAt: at,
        // Whoever writes has seen what came before.
        ...(sender === 'staff' ? { staffReadAt: at } : { customerReadAt: at }),
      })
      .where(eq(supportChatThreads.id, threadId));
  }

  async markRead(threadId: string, side: Side, messageId: string) {
    const column =
      side === 'staff'
        ? supportChatThreads.staffReadAt
        : supportChatThreads.customerReadAt;
    const at = sql`greatest(${column}, (
      select created_at from support_chat_messages
      where id = ${messageId} and thread_id = ${threadId}
    ))`;
    await this.db
      .update(supportChatThreads)
      .set(side === 'staff' ? { staffReadAt: at } : { customerReadAt: at })
      .where(eq(supportChatThreads.id, threadId));
  }

  async setBlocked(
    tx: Transaction,
    thread: { id: string; customerId: string | null },
    blocked: boolean,
    staffUserId: string,
    ip: string | null,
  ) {
    await tx
      .update(supportChatThreads)
      .set({
        blockedAt: blocked ? new Date() : null,
        blockedBy: blocked ? staffUserId : null,
        updatedAt: new Date(),
      })
      .where(eq(supportChatThreads.id, thread.id));
    await tx.insert(auditLogs).values({
      staffUserId,
      action: blocked ? 'support.block' : 'support.unblock',
      entity: 'customer',
      entityId: thread.customerId ?? thread.id,
      before: { supportBlocked: !blocked },
      after: { supportBlocked: blocked },
      ip,
    });
  }

  async messages(threadId: string) {
    const rows = await this.db
      .select()
      .from(supportChatMessages)
      .where(eq(supportChatMessages.threadId, threadId))
      .orderBy(desc(supportChatMessages.createdAt))
      .limit(MESSAGE_LIMIT);
    return rows.reverse();
  }

  list(query: SupportChatListQuery) {
    const text = query.q
      ? `%${query.q.replace(/[\\%_]/g, (char) => `\\${char}`)}%`
      : null;
    return this.db
      .select({
        id: supportChatThreads.id,
        customerId: customers.id,
        name: customers.fullName,
        phone: customers.phone,
        email: customers.email,
        avatarUrl: customers.avatarUrl,
        lastMessageAt: supportChatThreads.lastMessageAt,
        blockedAt: supportChatThreads.blockedAt,
        lastMessage: sql<string>`(
          select m.body from support_chat_messages m
          where m.thread_id = ${supportChatThreads.id}
          order by m.created_at desc limit 1
        )`,
        lastSender: sql<Side>`(
          select m.sender from support_chat_messages m
          where m.thread_id = ${supportChatThreads.id}
          order by m.created_at desc limit 1
        )`,
        unread: sql<number>`(
          select count(*)::int from support_chat_messages m
          where m.thread_id = ${supportChatThreads.id} and ${unreadByStaff}
        )`,
      })
      .from(supportChatThreads)
      .innerJoin(customers, eq(customers.id, supportChatThreads.customerId))
      .where(
        and(
          query.view === 'blocked'
            ? isNotNull(supportChatThreads.blockedAt)
            : and(isNull(supportChatThreads.blockedAt), this.hasWritten()),
          text
            ? or(
                ilike(customers.fullName, text),
                ilike(customers.phone, text),
                ilike(customers.email, text),
              )
            : undefined,
        ),
      )
      .orderBy(desc(supportChatThreads.lastMessageAt))
      .limit(THREAD_LIMIT);
  }

  /** Opening the chat window is not a conversation yet. */
  private hasWritten(): SQL {
    return sql`exists (
      select 1 from support_chat_messages m
      where m.thread_id = ${supportChatThreads.id} and m.sender = 'customer'
    )`;
  }

  async staffUnread() {
    const [row] = await this.db
      .select({
        messages: sql<number>`count(*)::int`,
        chats: sql<number>`count(distinct ${supportChatThreads.id})::int`,
        oldestAt: sql<string | null>`min(m.created_at)`,
      })
      .from(supportChatThreads)
      .innerJoin(
        sql`support_chat_messages m`,
        sql`m.thread_id = ${supportChatThreads.id}`,
      )
      .where(
        and(
          isNull(supportChatThreads.blockedAt),
          isNotNull(supportChatThreads.customerId),
          unreadByStaff,
        ),
      );
    return row!;
  }

  async blockedCount() {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(supportChatThreads)
      .where(
        and(
          isNotNull(supportChatThreads.blockedAt),
          isNotNull(supportChatThreads.customerId),
        ),
      );
    return row!.count;
  }

  async customerUnread(customerId: string) {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(supportChatThreads)
      .innerJoin(
        supportChatMessages,
        eq(supportChatMessages.threadId, supportChatThreads.id),
      )
      .where(
        and(
          eq(supportChatThreads.customerId, customerId),
          eq(supportChatMessages.sender, 'staff'),
          // The automatic greeting is not a reply.
          isNotNull(supportChatMessages.staffUserId),
          sql`(${supportChatThreads.customerReadAt} is null or ${supportChatMessages.createdAt} > ${supportChatThreads.customerReadAt})`,
        ),
      );
    return row!.count;
  }

  async customer(customerId: string) {
    const [row] = await this.db
      .select({
        id: customers.id,
        name: customers.fullName,
        phone: customers.phone,
        email: customers.email,
        avatarUrl: customers.avatarUrl,
        joinedAt: customers.createdAt,
      })
      .from(customers)
      .where(eq(customers.id, customerId))
      .limit(1);
    return row ?? null;
  }

  async customerOrders(customerId: string) {
    const [[totals], recent] = await Promise.all([
      this.db
        .select({
          count: sql<number>`count(*)::int`,
          paidEtb: sql<string>`coalesce(sum(${orders.totalEtb}) filter (where ${orders.paymentStatus} = 'success'), 0)`,
        })
        .from(orders)
        .where(eq(orders.customerId, customerId)),
      this.db
        .select({
          orderNumber: orders.orderNumber,
          totalEtb: orders.totalEtb,
          stage: orders.stage,
          paid: sql<boolean>`${orders.paymentStatus} = 'success'`,
          placedAt: orders.placedAt,
        })
        .from(orders)
        .where(eq(orders.customerId, customerId))
        .orderBy(desc(orders.placedAt))
        .limit(5),
    ]);
    return { count: totals!.count, paidEtb: totals!.paidEtb, recent };
  }

  private async customerName(db: Database | Transaction, customerId: string) {
    const [row] = await db
      .select({ fullName: customers.fullName })
      .from(customers)
      .where(eq(customers.id, customerId))
      .limit(1);
    return row?.fullName?.trim() || 'Customer';
  }
}
