import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { sqlRows } from '../../common/http/sql-rows.js';
import type { Database, Transaction } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import {
  auditLogs,
  chapaTransactions,
  orderEditHistory,
  orderEvents,
  orderItems,
  orders,
  outboxEvents,
  paymentChecks,
  payments,
  productImages,
  products,
  refundItems,
  refunds,
  reviews,
  shipmentEvents,
  shipments,
} from '../../database/schema/index.js';

@Injectable()
export class OrdersRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  transaction<T>(fn: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.db.transaction(fn);
  }

  listOrders(limit?: number) {
    const query = this.db.select().from(orders).orderBy(desc(orders.placedAt));
    return limit === undefined ? query : query.limit(limit);
  }

  listCustomerOrders(customerId: string) {
    return this.db
      .select()
      .from(orders)
      .where(eq(orders.customerId, customerId))
      .orderBy(desc(orders.placedAt));
  }

  async findByNumber(orderNumber: string) {
    const [row] = await this.db
      .select()
      .from(orders)
      .where(eq(orders.orderNumber, orderNumber))
      .limit(1);
    return row ?? null;
  }

  async lockByNumber(tx: Transaction, orderNumber: string) {
    const result = await tx.execute(sql`
      SELECT id FROM orders WHERE order_number = ${orderNumber} FOR UPDATE
    `);
    sqlRows(result);
    const [row] = await tx
      .select()
      .from(orders)
      .where(eq(orders.orderNumber, orderNumber))
      .limit(1);
    return row ?? null;
  }

  itemsFor(orderIds: string[]) {
    if (orderIds.length === 0) return Promise.resolve([]);
    return this.db
      .select()
      .from(orderItems)
      .where(inArray(orderItems.orderId, orderIds));
  }

  /** Which of these products the customer has not reviewed yet. */
  async unreviewedProducts(customerId: string, productIds: string[]) {
    if (productIds.length === 0) return new Set<string>();
    const rows = await this.db
      .select({ id: products.id })
      .from(products)
      .leftJoin(
        reviews,
        and(
          eq(reviews.productId, products.id),
          eq(reviews.customerId, customerId),
        ),
      )
      .where(
        and(
          inArray(products.id, productIds),
          eq(products.status, 'active'),
          isNull(reviews.id),
        ),
      );
    return new Set(rows.map((row) => row.id));
  }

  eventsFor(orderIds: string[], includePrivate: boolean) {
    if (orderIds.length === 0) return Promise.resolve([]);
    const filter = includePrivate
      ? inArray(orderEvents.orderId, orderIds)
      : and(
          inArray(orderEvents.orderId, orderIds),
          eq(orderEvents.isPrivate, false),
        );
    return this.db
      .select()
      .from(orderEvents)
      .where(filter)
      .orderBy(orderEvents.createdAt);
  }

  paymentsFor(orderIds: string[]) {
    if (orderIds.length === 0) return Promise.resolve([]);
    return this.db
      .select()
      .from(payments)
      .where(inArray(payments.orderId, orderIds))
      .orderBy(desc(payments.createdAt));
  }

  snapshotsFor(paymentIds: string[]) {
    if (paymentIds.length === 0) return Promise.resolve([]);
    return this.db
      .select()
      .from(chapaTransactions)
      .where(inArray(chapaTransactions.paymentId, paymentIds))
      .orderBy(desc(chapaTransactions.createdAt));
  }

  shipmentsFor(orderIds: string[]) {
    if (orderIds.length === 0) return Promise.resolve([]);
    return this.db
      .select()
      .from(shipments)
      .where(inArray(shipments.orderId, orderIds))
      .orderBy(desc(shipments.createdAt));
  }

  refundsFor(orderIds: string[]) {
    if (orderIds.length === 0) return Promise.resolve([]);
    return this.db
      .select()
      .from(refunds)
      .where(inArray(refunds.orderId, orderIds))
      .orderBy(desc(refunds.createdAt));
  }

  refundItemsFor(refundIds: string[]) {
    if (refundIds.length === 0) return Promise.resolve([]);
    return this.db
      .select()
      .from(refundItems)
      .where(inArray(refundItems.refundId, refundIds));
  }

  async imagesFor(productIds: string[]) {
    if (productIds.length === 0) return [];
    return this.db
      .select({
        productId: productImages.productId,
        url: productImages.url,
        sortOrder: productImages.sortOrder,
      })
      .from(productImages)
      .where(inArray(productImages.productId, productIds))
      .orderBy(productImages.sortOrder);
  }

  async latestChecks(orderId: string) {
    const [row] = await this.db
      .select()
      .from(paymentChecks)
      .where(eq(paymentChecks.orderId, orderId))
      .orderBy(desc(paymentChecks.createdAt))
      .limit(1);
    return row ?? null;
  }

  async currentShipment(tx: Transaction, orderId: string) {
    const [row] = await tx
      .select()
      .from(shipments)
      .where(and(eq(shipments.orderId, orderId), eq(shipments.isCurrent, true)))
      .limit(1);
    return row ?? null;
  }

  /** Ends attempts still open on an order that will not be paid. */
  async failOpenPayments(tx: Transaction, orderId: string, reason: string) {
    await tx
      .update(payments)
      .set({
        status: 'failed',
        failedAt: new Date(),
        failureReason: reason,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(payments.orderId, orderId),
          inArray(payments.status, ['pending', 'awaiting_verification']),
        ),
      );
  }

  itemsTx(tx: Transaction, orderId: string) {
    return tx
      .select()
      .from(orderItems)
      .where(eq(orderItems.orderId, orderId))
      .orderBy(orderItems.productId, orderItems.variantId);
  }

  async insertEvent(
    tx: Transaction,
    input: {
      orderId: string;
      type: (typeof orderEvents.$inferInsert)['type'];
      detail?: string | null;
      isPrivate?: boolean;
      staffUserId?: string | null;
    },
  ) {
    await tx.insert(orderEvents).values({
      orderId: input.orderId,
      type: input.type,
      detail: input.detail ?? null,
      isPrivate: input.isPrivate ?? false,
      staffUserId: input.staffUserId ?? null,
    });
  }

  async insertAudit(
    tx: Transaction,
    input: {
      staffUserId: string | null;
      action: string;
      entity: string;
      entityId: string;
      before?: Record<string, unknown> | null;
      after?: Record<string, unknown> | null;
      ip: string | null;
    },
  ) {
    await tx.insert(auditLogs).values({
      staffUserId: input.staffUserId,
      action: input.action,
      entity: input.entity,
      entityId: input.entityId,
      before: input.before ?? null,
      after: input.after ?? null,
      ip: input.ip,
    });
  }

  async insertOutbox(
    tx: Transaction,
    topic: string,
    payload: Record<string, unknown>,
  ) {
    await tx.insert(outboxEvents).values({ topic, payload });
  }

  async insertEditHistory(
    tx: Transaction,
    input: {
      orderId: string;
      staffUserId: string;
      before: Record<string, unknown>;
      after: Record<string, unknown>;
    },
  ) {
    await tx.insert(orderEditHistory).values(input);
  }

  async insertChecks(
    tx: Transaction,
    values: typeof paymentChecks.$inferInsert,
  ) {
    await tx.insert(paymentChecks).values(values);
  }

  async insertShipment(tx: Transaction, values: typeof shipments.$inferInsert) {
    const [row] = await tx.insert(shipments).values(values).returning();
    return row!;
  }

  async insertShipmentEvent(
    tx: Transaction,
    values: typeof shipmentEvents.$inferInsert,
  ) {
    await tx.insert(shipmentEvents).values(values);
  }

  async updateOrder(
    tx: Transaction,
    orderId: string,
    values: Partial<typeof orders.$inferInsert>,
  ) {
    await tx
      .update(orders)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(orders.id, orderId));
  }

  async updateShipment(
    tx: Transaction,
    shipmentId: string,
    values: Partial<typeof shipments.$inferInsert>,
  ) {
    await tx
      .update(shipments)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(shipments.id, shipmentId));
  }

  async clearStockTaken(tx: Transaction, orderId: string) {
    await tx
      .update(orderItems)
      .set({ stockTaken: 0 })
      .where(eq(orderItems.orderId, orderId));
  }

  async latestPaymentTx(tx: Transaction, orderId: string) {
    const [row] = await tx
      .select()
      .from(payments)
      .where(eq(payments.orderId, orderId))
      // The attempt that paid, if any. A later one may have been abandoned.
      .orderBy(
        desc(sql`${payments.status} = 'success'`),
        desc(payments.createdAt),
      )
      .limit(1);
    return row ?? null;
  }

  async latestSnapshotTx(tx: Transaction, paymentId: string) {
    const rows = await tx
      .select()
      .from(chapaTransactions)
      .where(eq(chapaTransactions.paymentId, paymentId))
      .orderBy(desc(chapaTransactions.createdAt));
    return rows.find((row) => row.status === 'success') ?? rows[0] ?? null;
  }

  async referenceTaken(
    tx: Transaction,
    reference: string,
    paymentId: string,
  ): Promise<boolean> {
    const [row] = await tx
      .select({ id: payments.id })
      .from(payments)
      .where(eq(payments.gatewayReference, reference))
      .limit(1);
    return Boolean(row && row.id !== paymentId);
  }

  async findRefundById(id: string) {
    const [row] = await this.db
      .select()
      .from(refunds)
      .where(eq(refunds.id, id))
      .limit(1);
    return row ?? null;
  }
}
