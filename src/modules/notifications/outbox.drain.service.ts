import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import type { Queue } from 'bullmq';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import { orders, outboxEvents } from '../../database/schema/index.js';
import { JOBS_QUEUE, SMS_JOB } from './jobs.constants.js';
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
    if (topic === 'application.submitted') {
      await this.notifications.notifyStaff({
        kind: 'driver',
        title:
          payload.kind === 'company'
            ? 'New delivery company application'
            : 'New driver application',
        body: String(payload.name),
        href: `/admin/drivers/applications${payload.kind === 'company' ? '?kind=company' : ''}`,
      });
      return;
    }
    if (topic === 'application.reviewed') {
      const { customerId, name, phone, approved, reason } = payload;
      await this.queue.add(
        'sms.application',
        { customerId, phone, approved, reason, messageId: eventId },
        // The text holds a phone number, so nothing of it stays in Redis.
        {
          ...SMS_JOB,
          jobId: `sms.application-${eventId}`,
          removeOnComplete: true,
        },
      );
      await this.notifications.notifyCustomer(String(customerId), {
        kind: 'driver',
        title: approved
          ? 'Your application is approved'
          : 'Your application was not accepted',
        body: approved ? String(name) : `${String(name)}: ${String(reason)}`,
        href: '/market/work-with-us/driver',
      });
      return;
    }
    if (topic === 'delivery-origin.changed') {
      await this.queue.add(
        'place-distance.run',
        {},
        { jobId: `place-distance.run-${eventId}` },
      );
      return;
    }
    if (topic === 'driver.requested') {
      await this.queue.add(
        'sms.driver-request',
        { requestId: payload.requestId, messageId: eventId },
        { ...SMS_JOB, jobId: `sms.driver-request-${eventId}` },
      );
      return;
    }
    if (topic === 'driver.released') {
      const { requestId, orderNumbers } = payload;
      await this.queue.add(
        'sms.driver-cancelled',
        { requestId, orderNumbers, messageId: eventId },
        { ...SMS_JOB, jobId: `sms.driver-cancelled-${eventId}` },
      );
      return;
    }
    if (topic === 'driver.answered') {
      const numbers = payload.orderNumbers as string[];
      const title = {
        accepted: 'Driver confirmed',
        declined: 'Driver declined, choose another',
        expired: 'Driver did not answer, choose another',
        withdrawn: 'Driver cannot make it, choose another',
      }[String(payload.outcome)];
      const orders =
        numbers.length === 1 ? numbers[0]! : `${numbers.length} orders`;
      await this.notifications.notifyStaff({
        kind: 'driver',
        title: title ?? 'Driver answered',
        body: `${String(payload.driverName)}: ${orders}${typeof payload.reason === 'string' ? `. ${payload.reason}` : ''}`,
        href:
          numbers.length === 1
            ? `/admin/orders/${numbers[0]}`
            : `/admin/orders/dispatch?tab=${payload.outcome === 'accepted' ? 'ready' : 'needs-driver'}`,
      });
      return;
    }
    const orderId = typeof payload.orderId === 'string' ? payload.orderId : '';
    if (topic === 'order.placed') {
      await this.queue.add(
        'sms.send',
        { orderId, kind: 'order', messageId: eventId },
        { ...SMS_JOB, jobId: `sms.send-order.placed-${orderId}` },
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
        title: 'Manual payment to check',
        href: '/admin/orders/payments',
      });
      return;
    }
    if (topic === 'payment.rejected') {
      await this.notifyCustomerForOrder(orderId, {
        kind: 'payment',
        title: 'Payment receipt not accepted, please pay again',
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
    if (topic === 'refund.requested') {
      await this.notifyStaffForOrder(payload, {
        kind: 'payment',
        title: 'New refund request',
        href: '/admin/orders/refunds',
      });
      return;
    }
    const refundTitle = {
      'refund.accepted': 'Refund accepted, we will send your money',
      'refund.rejected': 'Refund not accepted, see why',
      'refund.completed': 'Your refund was paid',
    }[topic];
    if (refundTitle) {
      await this.notifyCustomerForOrder(orderId, {
        kind: 'payment',
        title: refundTitle,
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
        { orderId, kind: 'payment', messageId: eventId },
        { ...SMS_JOB, jobId: `sms.send-payment.verified-${orderId}` },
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
        { orderId, kind: 'dispatch', messageId: eventId },
        // By event: an order that came back is sent out again.
        { ...SMS_JOB, jobId: `sms.send-order.dispatched-${eventId}` },
      );
      await this.notifications.notifyStaff({
        kind: 'order',
        title: 'Order dispatched',
        body: orderId,
        href: '/admin/orders/dispatch?tab=dispatched',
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
