import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { sqlRows } from '../../common/http/sql-rows.js';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import {
  orders,
  payments,
  stockReservations,
} from '../../database/schema/index.js';
import { InventoryService } from './inventory.service.js';

@Injectable()
export class ReservationExpiryService {
  private readonly logger = new Logger(ReservationExpiryService.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly inventory: InventoryService,
  ) {}

  async expireOrder(orderId: string): Promise<number> {
    return this.db.transaction(async (tx) => {
      const held = await tx
        .select()
        .from(stockReservations)
        .where(
          and(
            eq(stockReservations.orderId, orderId),
            eq(stockReservations.status, 'held'),
          ),
        );
      const due = held.filter((row) => row.expiresAt.getTime() <= Date.now());
      return this.releaseHeld(tx, due);
    });
  }

  async sweep(limit = 50): Promise<number> {
    return this.db.transaction(async (tx) => {
      const result = await tx.execute(sql`
        SELECT id, order_id, order_item_id, product_id, variant_id, quantity, expires_at, status
        FROM stock_reservations
        WHERE status = 'held' AND expires_at < now()
        ORDER BY expires_at
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      `);
      const rows = sqlRows<{
        id: string;
        order_id: string;
        order_item_id: string;
        product_id: string;
        variant_id: string | null;
        quantity: number;
      }>(result).map((row) => ({
        id: row.id,
        orderId: row.order_id,
        orderItemId: row.order_item_id,
        productId: row.product_id,
        variantId: row.variant_id,
        quantity: Number(row.quantity),
        status: 'held' as const,
      }));
      return this.releaseHeld(tx, rows);
    });
  }

  private async releaseHeld(
    tx: Parameters<Parameters<Database['transaction']>[0]>[0],
    held: Array<{
      id: string;
      orderId: string;
      productId: string;
      variantId: string | null;
      quantity: number;
      expiresAt?: Date;
      status?: string;
    }>,
  ): Promise<number> {
    let released = 0;
    const orderIds = new Set<string>();
    const now = Date.now();
    for (const reservation of held) {
      if (reservation.expiresAt && reservation.expiresAt.getTime() > now) {
        continue;
      }
      const [order] = await tx
        .select()
        .from(orders)
        .where(eq(orders.id, reservation.orderId))
        .limit(1);
      if (
        order?.paymentStatus === 'success' ||
        order?.paymentStatus === 'awaiting_verification'
      ) {
        continue;
      }
      await this.inventory.releaseReservation(tx, reservation);
      released += 1;
      orderIds.add(reservation.orderId);
    }

    for (const orderId of orderIds) {
      const stillHeld = await tx
        .select({ id: stockReservations.id })
        .from(stockReservations)
        .where(
          and(
            eq(stockReservations.orderId, orderId),
            eq(stockReservations.status, 'held'),
          ),
        )
        .limit(1);
      if (stillHeld.length > 0) continue;
      await tx
        .update(payments)
        .set({
          status: 'failed',
          failedAt: new Date(),
          failureReason: 'Reservation expired',
          updatedAt: new Date(),
        })
        .where(and(eq(payments.orderId, orderId), eq(payments.status, 'pending')));
      await tx
        .update(orders)
        .set({ paymentStatus: 'failed', updatedAt: new Date() })
        .where(
          and(eq(orders.id, orderId), eq(orders.paymentStatus, 'pending')),
        );
    }

    if (released > 0) {
      this.logger.log(`Released ${released} expired reservations`);
    }
    return released;
  }
}
