import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import type { Database, Transaction } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import {
  orderEvents,
  orders,
  payments,
  refundEvents,
  refunds,
} from '../../database/schema/index.js';

@Injectable()
export class RefundsRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  transaction<T>(fn: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.db.transaction(fn);
  }

  list() {
    return this.db.select().from(refunds).orderBy(desc(refunds.requestedAt));
  }

  async findById(id: string) {
    const [row] = await this.db
      .select()
      .from(refunds)
      .where(eq(refunds.id, id))
      .limit(1);
    return row ?? null;
  }

  async findByIdTx(tx: Transaction, id: string) {
    const [row] = await tx
      .select()
      .from(refunds)
      .where(eq(refunds.id, id))
      .limit(1);
    return row ?? null;
  }

  async findOpenForOrder(tx: Transaction, orderId: string) {
    const [row] = await tx
      .select()
      .from(refunds)
      .where(and(eq(refunds.orderId, orderId), eq(refunds.status, 'requested')))
      .limit(1);
    return row ?? null;
  }

  async findAnyForOrder(tx: Transaction, orderId: string) {
    const rows = await tx
      .select()
      .from(refunds)
      .where(eq(refunds.orderId, orderId))
      .orderBy(desc(refunds.createdAt));
    return rows[0] ?? null;
  }

  async findOrderByNumber(tx: Transaction, orderNumber: string) {
    const [row] = await tx
      .select()
      .from(orders)
      .where(eq(orders.orderNumber, orderNumber))
      .limit(1);
    return row ?? null;
  }

  async findOrderById(id: string) {
    const [row] = await this.db
      .select()
      .from(orders)
      .where(eq(orders.id, id))
      .limit(1);
    return row ?? null;
  }

  async latestSuccessPayment(tx: Transaction, orderId: string) {
    const [row] = await tx
      .select()
      .from(payments)
      .where(and(eq(payments.orderId, orderId), eq(payments.status, 'success')))
      .limit(1);
    return row ?? null;
  }

  async insert(
    tx: Transaction,
    values: typeof refunds.$inferInsert,
  ) {
    const [row] = await tx.insert(refunds).values(values).returning();
    return row!;
  }

  async markRefunded(
    tx: Transaction,
    id: string,
    input: { gatewayRefundId: string; staffUserId: string },
  ) {
    await tx
      .update(refunds)
      .set({
        status: 'refunded',
        gatewayRefundId: input.gatewayRefundId,
        refundedBy: input.staffUserId,
        refundedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(refunds.id, id));
  }

  async insertRefundEvent(
    tx: Transaction,
    values: typeof refundEvents.$inferInsert,
  ) {
    await tx.insert(refundEvents).values(values);
  }

  async insertOrderEvent(
    tx: Transaction,
    input: {
      orderId: string;
      type: 'refund-requested' | 'refunded';
      detail: string;
      staffUserId: string | null;
    },
  ) {
    await tx.insert(orderEvents).values({
      orderId: input.orderId,
      type: input.type,
      detail: input.detail,
      staffUserId: input.staffUserId,
    });
  }
}
