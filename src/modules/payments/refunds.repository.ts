import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import type { Database, Transaction } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import {
  orderEvents,
  orderItems,
  orders,
  outboxEvents,
  payments,
  refundEvents,
  refundItems,
  refundPhotos,
  refunds,
  staffUsers,
} from '../../database/schema/index.js';

@Injectable()
export class RefundsRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  transaction<T>(fn: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.db.transaction(fn);
  }

  /** Every refund with what staff need to decide and pay, newest first. */
  async list() {
    const rows = await this.db
      .select({
        refund: refunds,
        order: {
          orderNumber: orders.orderNumber,
          customerName: orders.customerName,
          phone: orders.phone,
          deliveredAt: orders.deliveredAt,
        },
        payment: {
          amountEtb: payments.amountEtb,
          method: payments.method,
          reference: payments.gatewayReference,
        },
        reviewedBy: staffUsers.fullName,
      })
      .from(refunds)
      .innerJoin(orders, eq(orders.id, refunds.orderId))
      .innerJoin(payments, eq(payments.id, refunds.paymentId))
      .leftJoin(staffUsers, eq(staffUsers.id, refunds.reviewedBy))
      .orderBy(desc(refunds.requestedAt));
    const ids = rows.map((row) => row.refund.id);
    if (ids.length === 0) return [];
    const [items, photos] = await Promise.all([
      this.db
        .select({
          refundId: refundItems.refundId,
          quantity: refundItems.quantity,
          amountEtb: refundItems.amountEtb,
          productName: orderItems.productName,
          variantName: orderItems.variantName,
          stockTaken: orderItems.stockTaken,
        })
        .from(refundItems)
        .innerJoin(orderItems, eq(orderItems.id, refundItems.orderItemId))
        .where(inArray(refundItems.refundId, ids)),
      this.db
        .select({
          refundId: refundPhotos.refundId,
          count: sql<number>`count(*)::int`,
        })
        .from(refundPhotos)
        .where(inArray(refundPhotos.refundId, ids))
        .groupBy(refundPhotos.refundId),
    ]);
    const itemsOf = new Map<string, typeof items>();
    for (const item of items) {
      const list = itemsOf.get(item.refundId);
      if (list) list.push(item);
      else itemsOf.set(item.refundId, [item]);
    }
    const photosOf = new Map(photos.map((row) => [row.refundId, row.count]));
    return rows.map((row) => ({
      ...row,
      items: itemsOf.get(row.refund.id) ?? [],
      photos: photosOf.get(row.refund.id) ?? 0,
    }));
  }

  /** The row stays locked, so two people cannot decide at the same time. */
  async lock(tx: Transaction, id: string) {
    const [row] = await tx
      .select()
      .from(refunds)
      .where(eq(refunds.id, id))
      .limit(1)
      .for('update');
    return row ?? null;
  }

  async forOrder(tx: Transaction, orderId: string) {
    return tx
      .select()
      .from(refunds)
      .where(eq(refunds.orderId, orderId))
      .orderBy(desc(refunds.createdAt));
  }

  /** Locks the order: one refund at a time is worked out for it. */
  async findOrderByNumber(tx: Transaction, orderNumber: string) {
    const [row] = await tx
      .select()
      .from(orders)
      .where(eq(orders.orderNumber, orderNumber))
      .limit(1)
      .for('update');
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

  /** Delivered to this customer within the longest refund time. */
  async deliveredWithProduct(customerId: string, productId: string) {
    return this.db
      .select({
        id: orders.id,
        orderNumber: orders.orderNumber,
        stage: orders.stage,
        paymentStatus: orders.paymentStatus,
        deliveredAt: orders.deliveredAt,
      })
      .from(orders)
      .innerJoin(orderItems, eq(orderItems.orderId, orders.id))
      .where(
        and(
          eq(orders.customerId, customerId),
          eq(orderItems.productId, productId),
          eq(orders.stage, 'delivered'),
          eq(orders.paymentStatus, 'success'),
          gte(
            orders.deliveredAt,
            sql`now() - make_interval(days => ${orderItems.refundDays})`,
          ),
        ),
      )
      .groupBy(orders.id)
      .orderBy(desc(orders.deliveredAt))
      .limit(5);
  }

  /** What decides whether an order can be refunded, and for how much. */
  async facts(orderId: string, db: Database | Transaction = this.db) {
    const items = await db
      .select({
        id: orderItems.id,
        productId: orderItems.productId,
        productName: orderItems.productName,
        quantity: orderItems.quantity,
        unitPriceEtb: orderItems.unitPriceEtb,
        refundDays: orderItems.refundDays,
      })
      .from(orderItems)
      .where(eq(orderItems.orderId, orderId));
    const past = await db
      .select()
      .from(refunds)
      .where(eq(refunds.orderId, orderId));
    const pastItems = past.length
      ? await db
          .select()
          .from(refundItems)
          .where(
            inArray(
              refundItems.refundId,
              past.map((row) => row.id),
            ),
          )
      : [];
    const [payment] = await db
      .select({ id: payments.id, amountEtb: payments.amountEtb })
      .from(payments)
      .where(and(eq(payments.orderId, orderId), eq(payments.status, 'success')))
      .limit(1);
    return {
      items,
      refunds: past,
      refundItems: pastItems,
      paymentId: payment?.id ?? null,
      paidEtb: payment?.amountEtb ?? null,
    };
  }

  /** The returned units, with how many of them were taken from stock. */
  async itemsWithStock(tx: Transaction, refundId: string) {
    return tx
      .select({
        orderItemId: orderItems.id,
        productId: orderItems.productId,
        variantId: orderItems.variantId,
        stockTaken: orderItems.stockTaken,
        quantity: refundItems.quantity,
      })
      .from(refundItems)
      .innerJoin(orderItems, eq(orderItems.id, refundItems.orderItemId))
      .where(eq(refundItems.refundId, refundId))
      .orderBy(asc(orderItems.productId), asc(orderItems.variantId));
  }

  async setStockTaken(tx: Transaction, orderItemId: string, quantity: number) {
    await tx
      .update(orderItems)
      .set({ stockTaken: quantity })
      .where(eq(orderItems.id, orderItemId));
  }

  async orderNumber(tx: Transaction, orderId: string) {
    const [row] = await tx
      .select({ orderNumber: orders.orderNumber })
      .from(orders)
      .where(eq(orders.id, orderId))
      .limit(1);
    return row!.orderNumber;
  }

  async photoIds(refundId: string) {
    const rows = await this.db
      .select({ mediaId: refundPhotos.mediaId })
      .from(refundPhotos)
      .where(eq(refundPhotos.refundId, refundId))
      .orderBy(asc(refundPhotos.sortOrder));
    return rows.map((row) => row.mediaId);
  }

  async insert(tx: Transaction, values: typeof refunds.$inferInsert) {
    const [row] = await tx.insert(refunds).values(values).returning();
    return row!;
  }

  async insertItems(
    tx: Transaction,
    refundId: string,
    lines: { orderItemId: string; quantity: number; amountEtb: string }[],
  ) {
    await tx
      .insert(refundItems)
      .values(lines.map((line) => ({ refundId, ...line })));
  }

  /** False: one of them already belongs to another refund. */
  async insertPhotos(tx: Transaction, refundId: string, mediaIds: string[]) {
    if (mediaIds.length === 0) return true;
    const saved = await tx
      .insert(refundPhotos)
      .values(
        mediaIds.map((mediaId, sortOrder) => ({
          refundId,
          mediaId,
          sortOrder,
        })),
      )
      .onConflictDoNothing({ target: refundPhotos.mediaId })
      .returning({ id: refundPhotos.id });
    return saved.length === mediaIds.length;
  }

  async update(
    tx: Transaction,
    id: string,
    values: Partial<typeof refunds.$inferInsert>,
  ) {
    await tx
      .update(refunds)
      .set({ ...values, updatedAt: new Date() })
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
      type:
        'refund-requested' | 'refund-accepted' | 'refund-rejected' | 'refunded';
      detail: string;
      staffUserId: string | null;
    },
  ) {
    await tx.insert(orderEvents).values(input);
  }

  async insertOutbox(
    tx: Transaction,
    topic: string,
    payload: Record<string, unknown>,
  ) {
    await tx.insert(outboxEvents).values({ topic, payload });
  }
}
