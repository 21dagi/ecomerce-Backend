import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { sqlRows } from '../../common/http/sql-rows.js';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import {
  orderEvents,
  orders,
  outboxEvents,
  payments,
} from '../../database/schema/index.js';
import {
  CUSTOMER_CANCELLED_REASON,
  expiredReason,
} from '../payments/payment-session.js';
import { InventoryService } from './inventory.service.js';

/**
 * Ends orders whose time has run out or that the customer gives up: unpaid,
 * or pay on delivery and not yet confirmed by staff. The held units go back on sale and the order is
 * cancelled. Paid orders and bank proof under review are never touched.
 */
@Injectable()
export class ReservationExpiryService {
  private readonly logger = new Logger(ReservationExpiryService.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly inventory: InventoryService,
  ) {}

  /** Orders past their deadline, oldest first. */
  async dueOrderIds(limit = 50): Promise<string[]> {
    const result = await this.db.execute(sql`
      SELECT o.id
      FROM orders o
      JOIN stock_reservations r ON r.order_id = o.id
      WHERE r.status = 'held'
        AND r.expires_at <= now()
        AND o.stage = 'new'
        AND o.payment_status IN ('pending', 'failed')
      GROUP BY o.id
      ORDER BY min(r.expires_at)
      LIMIT ${limit}
    `);
    return sqlRows<{ id: string }>(result).map((row) => row.id);
  }

  /** One transaction per order, so one bad order cannot block the others. */
  async sweep(limit = 50): Promise<number> {
    let expired = 0;
    for (const orderId of await this.dueOrderIds(limit)) {
      if (await this.expireOrder(orderId)) expired += 1;
    }
    return expired;
  }

  /** Returns false when the order was paid, changed, or still has time. */
  expireOrder(orderId: string): Promise<boolean> {
    return this.end(orderId, 'expired');
  }

  /** The customer gives up an order they did not pay for. */
  cancelUnpaid(orderId: string): Promise<boolean> {
    return this.end(orderId, 'customer');
  }

  private async end(
    orderId: string,
    cause: 'expired' | 'customer',
  ): Promise<boolean> {
    const freed = await this.db.transaction(async (tx) => {
      const [order] = await tx
        .select()
        .from(orders)
        .where(eq(orders.id, orderId))
        .limit(1)
        .for('update');
      if (
        !order ||
        order.stage !== 'new' ||
        (order.paymentStatus !== 'pending' && order.paymentStatus !== 'failed')
      ) {
        return null;
      }
      if (cause === 'expired') {
        // The deadline can move while a job waits, so it is read again here.
        const deadline = await this.inventory.holdDeadline(tx, order.id);
        if (!deadline || deadline.getTime() > Date.now()) return null;
      }

      const products = await this.inventory.releaseForOrder(tx, order.id);
      const now = new Date();
      const reason =
        cause === 'expired'
          ? expiredReason(order.paymentTiming)
          : CUSTOMER_CANCELLED_REASON;
      await tx
        .update(payments)
        .set({
          status: 'failed',
          failedAt: now,
          failureReason: reason,
          updatedAt: now,
        })
        .where(
          and(eq(payments.orderId, order.id), eq(payments.status, 'pending')),
        );
      await tx
        .update(orders)
        .set({
          stage: 'cancelled',
          paymentStatus: 'failed',
          cancelledAt: now,
          cancelReason: reason,
          updatedAt: now,
        })
        .where(eq(orders.id, order.id));
      await tx.insert(orderEvents).values({
        orderId: order.id,
        type: 'cancelled',
        detail: reason,
      });
      if (cause === 'expired') {
        await tx.insert(outboxEvents).values({
          topic: 'order.expired',
          payload: {
            orderId: order.id,
            orderNumber: order.orderNumber,
            paymentTiming: order.paymentTiming,
          },
        });
      }
      return products;
    });
    if (!freed) return false;
    this.inventory.announce(freed);
    this.logger.log(`Order ${orderId} ended: ${cause}`);
    return true;
  }
}
