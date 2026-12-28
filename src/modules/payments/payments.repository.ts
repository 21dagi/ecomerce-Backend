import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { sqlRows } from '../../common/http/sql-rows.js';
import { chapaAmount } from './chapa-amount.js';
import { isChapaGatewayMethod } from './gateway-method.js';
import { DEFAULT_RESERVATION_MINUTES } from './payment-session.js';
import type { Database, Transaction } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import {
  chapaTransactions,
  chapaWebhookEvents,
  bankReceipts,
  customers,
  discountCodes,
  discountRedemptions,
  orderEvents,
  orderItems,
  orders,
  productSalesStats,
  outboxEvents,
  paymentChecks,
  payments,
  storeSettings,
} from '../../database/schema/index.js';
import type { ChapaSnapshot } from './chapa.types.js';


@Injectable()
export class PaymentsRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  transaction<T>(fn: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.db.transaction(fn);
  }

  async findPaymentByTxRef(txRef: string) {
    const [row] = await this.db
      .select()
      .from(payments)
      .where(eq(payments.txRef, txRef))
      .limit(1);
    return row ?? null;
  }

  async findOrderByNumber(orderNumber: string) {
    const [row] = await this.db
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

  async findOrderByIdTx(tx: Transaction, id: string) {
    const [row] = await tx
      .select()
      .from(orders)
      .where(eq(orders.id, id))
      .limit(1);
    return row ?? null;
  }

  async findPaymentById(id: string) {
    const [row] = await this.db
      .select()
      .from(payments)
      .where(eq(payments.id, id))
      .limit(1);
    return row ?? null;
  }

  async findLatestPayment(orderId: string) {
    const [row] = await this.db
      .select()
      .from(payments)
      .where(eq(payments.orderId, orderId))
      .orderBy(desc(payments.createdAt))
      .limit(1);
    return row ?? null;
  }

  async latestSnapshot(paymentId: string) {
    const [row] = await this.db
      .select()
      .from(chapaTransactions)
      .where(eq(chapaTransactions.paymentId, paymentId))
      .orderBy(desc(chapaTransactions.createdAt))
      .limit(1);
    return row ?? null;
  }

  async latestSuccessSnapshot(paymentId: string) {
    const rows = await this.db
      .select()
      .from(chapaTransactions)
      .where(eq(chapaTransactions.paymentId, paymentId))
      .orderBy(desc(chapaTransactions.createdAt));
    return rows.find((row) => row.status === 'success') ?? rows[0] ?? null;
  }

  async insertChapaSnapshot(input: {
    paymentId: string;
    orderId: string;
    source: 'initialize' | 'verify' | 'webhook' | 'callback';
    snapshot: ChapaSnapshot;
    raw: Record<string, unknown>;
    httpStatus?: number;
    txRef: string;
  }) {
    const amount =
      input.snapshot.amount === null || input.snapshot.amount === undefined
        ? null
        : String(input.snapshot.amount);
    const charge =
      input.snapshot.charge === null || input.snapshot.charge === undefined
        ? null
        : String(input.snapshot.charge);
    await this.db.insert(chapaTransactions).values({
      paymentId: input.paymentId,
      orderId: input.orderId,
      source: input.source,
      event: input.snapshot.event ?? null,
      firstName: input.snapshot.first_name ?? null,
      lastName: input.snapshot.last_name ?? null,
      email: input.snapshot.email ?? null,
      mobile: input.snapshot.mobile ?? null,
      currency: input.snapshot.currency ?? null,
      amount,
      amountEtb: amount ? chapaAmount(amount) : null,
      charge,
      chargeEtb: charge ? chapaAmount(charge) : null,
      status: asChapaStatus(input.snapshot.status),
      mode: input.snapshot.mode === 'live' ? 'live' : 'test',
      reference: input.snapshot.reference ?? null,
      failureReason: input.snapshot.failure_reason ?? null,
      type: input.snapshot.type ?? null,
      txRef: input.txRef,
      paymentMethod: input.snapshot.payment_method ?? null,
      customization: input.snapshot.customization ?? null,
      meta: input.snapshot.meta ?? null,
      rawPayload: input.raw,
      httpStatus: input.httpStatus ?? null,
    });
  }

  async insertWebhookEvent(input: {
    event: string;
    txRef: string | null;
    reference: string | null;
    signatureValid: boolean;
    payloadHash: string;
    payload: Record<string, unknown>;
    headers: Record<string, unknown>;
    paymentId?: string | null;
  }) {
    const [row] = await this.db
      .insert(chapaWebhookEvents)
      .values({
        event: input.event,
        txRef: input.txRef,
        reference: input.reference,
        signatureValid: input.signatureValid,
        payloadHash: input.payloadHash,
        payload: input.payload,
        headers: input.headers,
        paymentId: input.paymentId ?? null,
      })
      .returning();
    return row!;
  }

  async findValidWebhookDuplicate(payloadHash: string) {
    const [row] = await this.db
      .select()
      .from(chapaWebhookEvents)
      .where(
        and(
          eq(chapaWebhookEvents.payloadHash, payloadHash),
          eq(chapaWebhookEvents.signatureValid, true),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async markWebhookProcessed(
    id: string,
    result: 'accepted' | 'duplicate' | 'rejected',
    paymentId: string | null,
  ) {
    await this.db
      .update(chapaWebhookEvents)
      .set({
        processedAt: new Date(),
        processResult: result,
        paymentId,
      })
      .where(eq(chapaWebhookEvents.id, id));
  }

  async orderIdOf(tx: Transaction, paymentId: string) {
    const [row] = await tx
      .select({ orderId: payments.orderId })
      .from(payments)
      .where(eq(payments.id, paymentId))
      .limit(1);
    return row?.orderId ?? null;
  }

  async lockPayment(tx: Transaction, paymentId: string) {
    const result = await tx.execute(sql`
      SELECT id FROM payments WHERE id = ${paymentId} FOR UPDATE
    `);
    sqlRows(result);
    const [row] = await tx
      .select()
      .from(payments)
      .where(eq(payments.id, paymentId))
      .limit(1);
    return row ?? null;
  }

  async lockOrder(tx: Transaction, orderId: string) {
    const [row] = await tx
      .select()
      .from(orders)
      .where(eq(orders.id, orderId))
      .limit(1)
      .for('update');
    return row ?? null;
  }

  async latestPaymentTx(tx: Transaction, orderId: string) {
    const [row] = await tx
      .select()
      .from(payments)
      .where(eq(payments.orderId, orderId))
      .orderBy(desc(payments.createdAt))
      .limit(1);
    return row ?? null;
  }

  /** Unpaid pay-first orders of a customer, soonest deadline first. */
  listOpenSessions(customerId: string) {
    return this.db
      .select()
      .from(orders)
      .where(
        and(
          eq(orders.customerId, customerId),
          eq(orders.stage, 'new'),
          eq(orders.paymentTiming, 'pre'),
          inArray(orders.paymentStatus, ['pending', 'failed']),
          isNotNull(orders.reservationExpiresAt),
        ),
      )
      .orderBy(asc(orders.reservationExpiresAt));
  }

  async customerEmail(customerId: string) {
    const [row] = await this.db
      .select({ email: customers.email })
      .from(customers)
      .where(eq(customers.id, customerId))
      .limit(1);
    return row?.email ?? null;
  }

  async insertPayment(
    tx: Transaction,
    values: typeof payments.$inferInsert,
  ) {
    const [row] = await tx.insert(payments).values(values).returning();
    return row!;
  }

  async setPaymentMethod(
    tx: Transaction,
    paymentId: string,
    method: (typeof payments.$inferSelect)['method'],
  ) {
    const [row] = await tx
      .update(payments)
      .set({
        method,
        mode: isChapaGatewayMethod(method) ? 'test' : null,
        updatedAt: new Date(),
      })
      .where(eq(payments.id, paymentId))
      .returning();
    return row!;
  }

  async reopenOrderPayment(
    tx: Transaction,
    orderId: string,
    method: (typeof payments.$inferSelect)['method'],
  ) {
    await tx
      .update(orders)
      .set({
        paymentMethod: method,
        paymentStatus: 'pending',
        updatedAt: new Date(),
      })
      .where(eq(orders.id, orderId));
  }

  async setOrderPaymentStatus(
    tx: Transaction,
    orderId: string,
    paymentStatus: (typeof orders.$inferSelect)['paymentStatus'],
  ) {
    await tx
      .update(orders)
      .set({ paymentStatus, updatedAt: new Date() })
      .where(eq(orders.id, orderId));
  }

  async setPaymentDeadline(tx: Transaction, orderId: string, deadline: Date) {
    await tx
      .update(orders)
      .set({ reservationExpiresAt: deadline, updatedAt: new Date() })
      .where(eq(orders.id, orderId));
  }

  async markDuplicate(tx: Transaction, paymentId: string, reason: string) {
    await tx
      .update(payments)
      .set({ status: 'failed', failureReason: reason, updatedAt: new Date() })
      .where(eq(payments.id, paymentId));
  }

  async insertPrivateNote(tx: Transaction, orderId: string, detail: string) {
    await tx
      .insert(orderEvents)
      .values({ orderId, type: 'note', detail, isPrivate: true });
  }

  async reservationMinutes(): Promise<number> {
    const [row] = await this.db
      .select({ minutes: storeSettings.reservationMinutes })
      .from(storeSettings)
      .limit(1);
    return row?.minutes ?? DEFAULT_RESERVATION_MINUTES;
  }

  async markPaymentSuccess(
    tx: Transaction,
    paymentId: string,
    input: {
      gatewayReference: string | null;
      gatewayMethod: string | null;
      mode: 'test' | 'live' | null;
    },
  ) {
    await tx
      .update(payments)
      .set({
        status: 'success',
        gatewayReference: input.gatewayReference,
        gatewayMethod: input.gatewayMethod,
        mode: input.mode,
        // A late success can follow a failure.
        failedAt: null,
        failureReason: null,
        paidAt: new Date(),
        verifiedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(payments.id, paymentId));
  }

  async markVerifiedBy(tx: Transaction, paymentId: string, staffUserId: string) {
    await tx
      .update(payments)
      .set({ verifiedBy: staffUserId, verifiedAt: new Date(), updatedAt: new Date() })
      .where(eq(payments.id, paymentId));
  }

  async markOrderPaid(
    tx: Transaction,
    orderId: string,
    method: (typeof payments.$inferSelect)['method'],
  ) {
    await tx
      .update(orders)
      .set({
        paymentStatus: 'success',
        // The attempt that paid, not the last one that was tried.
        paymentMethod: method,
        updatedAt: new Date(),
      })
      .where(eq(orders.id, orderId));
    await tx.insert(orderEvents).values({
      orderId,
      type: 'paid',
      detail: 'Payment verified',
    });
    await this.recordSoldQuantities(tx, orderId);
  }

  async recordSoldQuantities(tx: Transaction, orderId: string) {
    const lines = await tx
      .select({
        productId: orderItems.productId,
        quantity: orderItems.quantity,
      })
      .from(orderItems)
      .where(eq(orderItems.orderId, orderId));
    const now = new Date();
    for (const line of lines) {
      await tx
        .insert(productSalesStats)
        .values({
          productId: line.productId,
          soldQty: line.quantity,
          orderCount: 1,
          lastSoldAt: now,
        })
        .onConflictDoUpdate({
          target: productSalesStats.productId,
          set: {
            soldQty: sql`${productSalesStats.soldQty} + ${line.quantity}`,
            orderCount: sql`${productSalesStats.orderCount} + 1`,
            lastSoldAt: now,
            updatedAt: now,
          },
        });
    }
  }

  async markPaymentFailed(
    tx: Transaction,
    paymentId: string,
    reason: string,
  ) {
    await tx
      .update(payments)
      .set({
        status: 'failed',
        failedAt: new Date(),
        failureReason: reason,
        updatedAt: new Date(),
      })
      .where(and(eq(payments.id, paymentId), eq(payments.status, 'pending')));
  }

  async markOrderPaymentFailed(tx: Transaction, orderId: string) {
    await tx
      .update(orders)
      .set({ paymentStatus: 'failed', updatedAt: new Date() })
      .where(and(eq(orders.id, orderId), eq(orders.paymentStatus, 'pending')));
    await tx.insert(orderEvents).values({
      orderId,
      type: 'payment-failed',
      detail: 'Payment failed',
    });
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

  async insertChecks(
    tx: Transaction,
    values: typeof paymentChecks.$inferInsert,
  ) {
    await tx.insert(paymentChecks).values(values);
  }

  async redeemDiscount(
    tx: Transaction,
    input: {
      discountId: string;
      orderId: string;
      customerId: string | null;
      phone: string;
      amountEtb: string;
    },
  ) {
    await tx
      .update(discountCodes)
      .set({
        usedCount: sql`${discountCodes.usedCount} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(discountCodes.id, input.discountId));
    await tx.insert(discountRedemptions).values({
      discountId: input.discountId,
      orderId: input.orderId,
      customerId: input.customerId,
      phone: input.phone,
      amountEtb: input.amountEtb,
    });
  }

  async insertOutbox(
    tx: Transaction,
    topic: string,
    payload: Record<string, unknown>,
  ) {
    await tx.insert(outboxEvents).values({ topic, payload });
  }

  async setCheckoutUrl(paymentId: string, checkoutUrl: string) {
    await this.db
      .update(payments)
      .set({ checkoutUrl, updatedAt: new Date() })
      .where(eq(payments.id, paymentId));
  }

  async attachReceipt(tx: Transaction, paymentId: string, mediaId: string) {
    await tx
      .update(payments)
      .set({ receiptMediaId: mediaId, updatedAt: new Date() })
      .where(eq(payments.id, paymentId));
  }

  async findBankReceipt(paymentId: string) {
    const [row] = await this.db
      .select()
      .from(bankReceipts)
      .where(eq(bankReceipts.paymentId, paymentId))
      .limit(1);
    return row ?? null;
  }

  async insertBankReceipt(
    tx: Transaction,
    values: typeof bankReceipts.$inferInsert,
  ) {
    await tx.insert(bankReceipts).values(values);
  }

  async reviewBankReceipt(
    tx: Transaction,
    paymentId: string,
    input: {
      decision: 'approved' | 'rejected';
      staffUserId: string;
      note?: string;
    },
  ) {
    await tx
      .update(bankReceipts)
      .set({
        decision: input.decision,
        reviewedBy: input.staffUserId,
        reviewedAt: new Date(),
        note: input.note ?? null,
      })
      .where(eq(bankReceipts.paymentId, paymentId));
  }

  async markBankRejected(
    tx: Transaction,
    paymentId: string,
    input: { reason: string; staffUserId: string },
  ) {
    const payment = await this.lockPayment(tx, paymentId);
    if (!payment) return;
    await tx
      .update(payments)
      .set({
        status: 'failed',
        failedAt: new Date(),
        failureReason: input.reason,
        rejectedBy: input.staffUserId,
        rejectedAt: new Date(),
        rejectReason: input.reason,
        updatedAt: new Date(),
      })
      .where(eq(payments.id, paymentId));
    await tx
      .update(orders)
      .set({ paymentStatus: 'failed', updatedAt: new Date() })
      .where(eq(orders.id, payment.orderId));
    await tx.insert(orderEvents).values({
      orderId: payment.orderId,
      type: 'payment-failed',
      detail: input.reason,
      staffUserId: input.staffUserId,
    });
  }

  async markAwaitingVerification(
    tx: Transaction,
    paymentId: string,
    orderId: string,
  ) {
    await tx
      .update(payments)
      .set({ status: 'awaiting_verification', updatedAt: new Date() })
      .where(eq(payments.id, paymentId));
    await tx
      .update(orders)
      .set({ paymentStatus: 'awaiting_verification', updatedAt: new Date() })
      .where(eq(orders.id, orderId));
  }
}

function asChapaStatus(
  value: string | null | undefined,
): 'success' | 'pending' | 'failed/cancelled' | 'refunded' | 'reversed' | null {
  if (
    value === 'success' ||
    value === 'pending' ||
    value === 'failed/cancelled' ||
    value === 'refunded' ||
    value === 'reversed'
  ) {
    return value;
  }
  if (value === 'failed' || value === 'cancelled') return 'failed/cancelled';
  return null;
}
