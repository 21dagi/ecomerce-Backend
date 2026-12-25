import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import type { Queue } from 'bullmq';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import { orders, outboxEvents } from '../../database/schema/index.js';
import { JOBS_QUEUE } from './jobs.constants.js';
import { NotificationsService } from './notifications.service.js';

@Injectable()
export class OutboxDrainService {
  private readonly logger = new Logger(OutboxDrainService.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    @InjectQueue(JOBS_QUEUE) private readonly queue: Queue,
    private readonly notifications: NotificationsService,
  ) {}

  async drain(limit = 50): Promise<number> {
    const unpublished = await this.db
      .select()
      .from(outboxEvents)
      .where(isNull(outboxEvents.publishedAt))
      .orderBy(outboxEvents.createdAt)
      .limit(limit);

    let published = 0;
    for (const event of unpublished) {
      try {
        await this.publish(event.topic, event.payload, event.id);
        await this.db
          .update(outboxEvents)
          .set({ publishedAt: new Date() })
          .where(
            and(
              eq(outboxEvents.id, event.id),
              isNull(outboxEvents.publishedAt),
            ),
          );
        published += 1;
      } catch (error) {
        this.logger.warn(
          `Outbox ${event.id} publish failed: ${error instanceof Error ? error.message : 'unknown'}`,
        );
      }
    }
    return published;
  }

  private async publish(
    topic: string,
    payload: Record<string, unknown>,
    eventId: string,
  ) {
    const orderId = typeof payload.orderId === 'string' ? payload.orderId : '';
    if (topic === 'order.placed') {
      await this.queue.add(
        'sms.send',
        { orderId, kind: 'order' },
        { jobId: `sms.send-order.placed-${orderId}` },
      );
      const expiresAt =
        typeof payload.expiresAt === 'string'
          ? Date.parse(payload.expiresAt)
          : Date.now();
      const delay = Math.max(0, expiresAt - Date.now());
      await this.queue.add(
        'reservation.expire',
        { orderId },
        { jobId: `reservation.expire-${orderId}`, delay },
      );
      await this.notifyCustomerForOrder(orderId, {
        kind: 'order',
        title: 'Order received',
      });
      return;
    }
    if (topic === 'payment.verified') {
      await this.queue.add(
        'sms.send',
        { orderId, kind: 'payment' },
        { jobId: `sms.send-payment.verified-${orderId}` },
      );
      const orderNumber =
        typeof payload.orderNumber === 'string' ? payload.orderNumber : '';
      await this.notifications.notifyStaff({
        kind: 'payment',
        title: 'Payment ready to confirm',
        body: orderNumber,
        href: orderNumber ? `/admin/orders/${orderNumber}` : '/admin/orders/payments',
        entity: 'payment',
        entityId: typeof payload.paymentId === 'string' ? payload.paymentId : undefined,
      });
      await this.notifyCustomerForOrder(orderId, {
        kind: 'payment',
        title: 'Payment confirmed',
        orderNumber,
      });
      return;
    }
    if (topic === 'order.dispatched') {
      await this.queue.add(
        'sms.send',
        { orderId, kind: 'dispatch' },
        { jobId: `sms.send-order.dispatched-${orderId}` },
      );
      await this.notifications.notifyStaff({
        kind: 'order',
        title: 'Order dispatched',
        body: orderId,
        href: '/admin/orders/dispatch',
        entity: 'order',
        entityId: orderId || undefined,
      });
      await this.notifyCustomerForOrder(orderId, {
        kind: 'order',
        title: 'Order dispatched',
      });
    }
  }

  private async notifyCustomerForOrder(
    orderId: string,
    input: { kind: 'order' | 'payment'; title: string; orderNumber?: string },
  ) {
    if (!orderId) return;
    const [order] = await this.db
      .select({
        id: orders.id,
        customerId: orders.customerId,
        orderNumber: orders.orderNumber,
      })
      .from(orders)
      .where(eq(orders.id, orderId))
      .limit(1);
    if (!order?.customerId) return;
    const orderNumber = input.orderNumber || order.orderNumber;
    await this.notifications.notifyCustomer(order.customerId, {
      kind: input.kind,
      title: input.title,
      body: orderNumber,
      href: `/market/track?order=${encodeURIComponent(orderNumber)}`,
      entity: 'order',
      entityId: order.id,
    });
  }
}
