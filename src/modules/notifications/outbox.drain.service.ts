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
      if (typeof payload.expiresAt === 'string') {
        const delay = Math.max(0, Date.parse(payload.expiresAt) - Date.now());
        await this.queue.add(
          'reservation.expire',
          { orderId },
          { jobId: `reservation.expire-${orderId}`, delay },
        );
      }
      if (payload.paymentTiming !== 'post') {
        await this.notifyCustomerForOrder(orderId, {
          kind: 'payment',
          title: 'Order confirmed, payment pending',
          page: 'pay',
        });
        return;
      }
      await this.notifyStaffForOrder(payload, {
        kind: 'order',
        title: 'New pay on delivery order',
      });
      await this.notifyCustomerForOrder(orderId, {
        kind: 'order',
        title: 'Order confirmed, pay when you receive it',
      });
      return;
    }
    if (topic === 'order.expired' && payload.paymentTiming === 'post') {
      await this.notifyStaffForOrder(payload, {
        kind: 'order',
        title: 'Order cancelled, it was not confirmed in time',
      });
      await this.notifyCustomerForOrder(orderId, {
        kind: 'order',
        title: 'Order cancelled, we could not confirm it in time',
        page: 'pay',
      });
      return;
    }
    if (topic === 'order.expired') {
      await this.notifyCustomerForOrder(orderId, {
        kind: 'order',
        title: 'Order expired, it was not paid in time',
        page: 'pay',
      });
      return;
    }
    if (topic === 'payment.proof') {
      await this.notifyStaffForOrder(payload, {
        kind: 'payment',
        title: 'Bank receipt to check',
        href: '/admin/orders/payments',
      });
      return;
    }
    if (topic === 'payment.rejected') {
      await this.notifyCustomerForOrder(orderId, {
        kind: 'payment',
        title: 'Bank receipt not accepted, please pay again',
        page: 'pay',
      });
      return;
    }
    if (topic === 'payment.late') {
      await this.notifyStaffForOrder(payload, {
        kind: 'payment',
        title: 'Paid after cancellation, refund needed',
      });
      await this.notifyCustomerForOrder(orderId, {
        kind: 'payment',
        title: 'Payment came after the order was cancelled, we will refund you',
        page: 'pay',
      });
      return;
    }
    if (topic === 'payment.duplicate') {
      await this.notifyStaffForOrder(payload, {
        kind: 'payment',
        title: 'Paid twice, refund the second payment',
      });
      return;
    }
    if (topic === 'payment.verified') {
      await this.queue.add(
        'sms.send',
        { orderId, kind: 'payment' },
        { jobId: `sms.send-payment.verified-${orderId}` },
      );
      // Cash is recorded by staff at handover, so there is nothing to confirm.
      if (payload.cash !== true) {
        await this.notifyStaffForOrder(payload, {
          kind: 'payment',
          title: 'Payment ready to confirm',
        });
      }
      await this.notifyCustomerForOrder(orderId, {
        kind: 'payment',
        title: 'Payment confirmed',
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

  private async notifyStaffForOrder(
    payload: Record<string, unknown>,
    input: { kind: 'order' | 'payment'; title: string; href?: string },
  ) {
    const text = (key: string) => {
      const value = payload[key];
      return typeof value === 'string' ? value : '';
    };
    const orderNumber = text('orderNumber');
    await this.notifications.notifyStaff({
      kind: input.kind,
      title: input.title,
      body: orderNumber,
      href:
        input.href ??
        (orderNumber ? `/admin/orders/${orderNumber}` : '/admin/orders'),
      entity: input.kind,
      entityId:
        (input.kind === 'payment' ? text('paymentId') : text('orderId')) ||
        undefined,
    });
  }

  private async notifyCustomerForOrder(
    orderId: string,
    input: {
      kind: 'order' | 'payment';
      title: string;
      /** `pay` opens the payment step, which also explains expired orders. */
      page?: 'track' | 'pay';
    },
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
    const query = `?order=${encodeURIComponent(order.orderNumber)}`;
    await this.notifications.notifyCustomer(order.customerId, {
      kind: input.kind,
      title: input.title,
      body: order.orderNumber,
      href: `/market/${input.page === 'pay' ? 'checkout' : 'track'}${query}`,
      entity: 'order',
      entityId: order.id,
    });
  }
}
