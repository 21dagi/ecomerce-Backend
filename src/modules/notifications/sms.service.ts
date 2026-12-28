import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { describeError } from '../../common/errors/describe-error.js';
import { ENV } from '../../config/env.js';
import type { Env } from '../../config/env.schema.js';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import { normalizeEtPhone } from '../../common/phone/normalize-et-phone.js';
import {
  customers,
  deliveryRequestOrders,
  deliveryRequests,
  orders,
  shipments,
  smsMessages,
  storeSettings,
} from '../../database/schema/index.js';
import { effectiveStatus } from '../delivery-requests/delivery-status.js';
import { driverLink, linkCode } from '../delivery-requests/driver-link.js';
import { addisTime, shortDay } from '../delivery-requests/request-dates.js';
import { NotificationsService } from './notifications.service.js';
import {
  SMS_PROVIDER,
  type SmsProvider,
  SmsRejectedError,
} from './sms/sms-provider.js';

export type SmsKind = 'order_placed' | 'payment_confirmed' | 'dispatched';

/** Which row to save under, and whether the queue will try again. */
export interface SmsDelivery {
  messageId: string;
  lastAttempt: boolean;
}

type SmsContent = Pick<
  typeof smsMessages.$inferInsert,
  | 'orderId'
  | 'shipmentId'
  | 'deliveryRequestId'
  | 'phone'
  | 'templateKind'
  | 'body'
>;

@Injectable()
export class SmsService {
  private readonly logger = new Logger(SmsService.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(ENV) private readonly env: Env,
    @Inject(SMS_PROVIDER) private readonly provider: SmsProvider,
    private readonly notifications: NotificationsService,
  ) {}

  async sendForOrder(
    orderId: string,
    kind: SmsKind,
    delivery: SmsDelivery,
  ): Promise<void> {
    const [order] = await this.db
      .select()
      .from(orders)
      .where(eq(orders.id, orderId))
      .limit(1);
    if (!order) return;

    // Every shipment announces its driver, not only the first.
    const shipment =
      kind === 'dispatched' ? await this.currentShipment(orderId) : null;
    // Back in the shop before the text went out.
    if (kind === 'dispatched' && !shipment) return;

    const existing = await this.db
      .select()
      .from(smsMessages)
      .where(
        and(
          eq(smsMessages.orderId, orderId),
          eq(smsMessages.templateKind, kind),
          shipment ? eq(smsMessages.shipmentId, shipment.id) : undefined,
        ),
      );
    if (existing.some((row) => row.id !== delivery.messageId)) return;

    const settings = await this.settings();
    const template =
      kind === 'order_placed'
        ? (settings?.orderSms ?? 'Gibe: order {order} received. {payment}')
        : kind === 'payment_confirmed'
          ? (settings?.paymentSms ??
            'Gibe: payment for order {order} is confirmed. Thank you.')
          : (settings?.dispatchSms ??
            'Gibe: order {order} is on the way with {courier}, {phone}.');

    const body = template
      .replaceAll('{order}', order.orderNumber)
      .replaceAll('{payment}', paymentLine(order))
      .replaceAll('{courier}', shipment?.courierName ?? '')
      .replaceAll('{phone}', shipment?.courierPhone ?? '');
    await this.send(
      {
        orderId: order.id,
        shipmentId: shipment?.id,
        phone: order.phone,
        templateKind: kind,
        body,
      },
      delivery,
    );
  }

  /** Asks a driver to answer through their link. */
  async sendDriverRequest(
    requestId: string,
    delivery: SmsDelivery,
  ): Promise<void> {
    const request = await this.findRequest(requestId);
    // Answered, cancelled or too late while the text waited to be sent.
    if (!request || effectiveStatus(request) !== 'waiting') return;
    const code = linkCode(this.env, request);
    if (!code) {
      this.logger.error(
        `Delivery request ${requestId} was made with an old SESSION_SECRET`,
      );
      return;
    }
    const [count, settings] = await Promise.all([
      this.db.$count(
        deliveryRequestOrders,
        and(
          eq(deliveryRequestOrders.requestId, requestId),
          eq(deliveryRequestOrders.isCurrent, true),
        ),
      ),
      this.settings(),
    ]);
    const template =
      settings?.driverSms ??
      'Gibe: {count} to deliver on {date}. Please answer before {time}: {link}';
    const body = // Without the link the driver could not answer at all.
    (template.includes('{link}') ? template : `${template} {link}`)
      .replaceAll('{count}', orderCount(count))
      .replaceAll('{date}', shortDay(request.deliveryDate))
      .replaceAll('{time}', addisTime(request.expiresAt))
      .replaceAll('{link}', driverLink(this.env, code));
    const sent = await this.send(
      {
        deliveryRequestId: requestId,
        phone: request.driverPhone,
        templateKind: 'driver_request',
        body,
      },
      delivery,
      code,
    );
    if (sent) return;
    await this.notifications.notifyStaff({
      kind: 'driver',
      title: 'The SMS to the driver was not sent',
      body: `${request.driverName}, ${request.driverPhone}`,
      href: '/admin/orders/dispatch?tab=waiting',
    });
  }

  /** For a driver who had confirmed. */
  async sendDriverCancelled(
    requestId: string,
    orderNumbers: string[],
    delivery: SmsDelivery,
  ): Promise<void> {
    const request = await this.findRequest(requestId);
    if (!request) return;
    const what =
      orderNumbers.length === 1
        ? `order ${orderNumbers[0]} is`
        : `${orderCount(orderNumbers.length)} are`;
    await this.send(
      {
        deliveryRequestId: requestId,
        phone: request.driverPhone,
        templateKind: 'driver_cancelled',
        body: `Gibe: ${what} cancelled for ${shortDay(request.deliveryDate)}. Please do not deliver.`,
      },
      delivery,
    );
  }

  /**
   * Tells an applicant about the decision. Companies may give a landline or
   * short code, which cannot receive SMS: then the account's phone is used.
   */
  async sendApplicationResult(
    input: {
      customerId: string;
      phone: string;
      approved: boolean;
      reason: string;
    },
    delivery: SmsDelivery,
  ): Promise<void> {
    const [customer] = await this.db
      .select({ phone: customers.phone })
      .from(customers)
      .where(eq(customers.id, input.customerId))
      .limit(1);
    const phone =
      normalizeEtPhone(input.phone) ?? normalizeEtPhone(customer?.phone ?? '');
    if (!phone) return;
    await this.send(
      {
        phone,
        templateKind: input.approved
          ? 'application_approved'
          : 'application_rejected',
        body: input.approved
          ? 'Gibe: your application is approved. Drivers get their delivery requests by SMS.'
          : `Gibe: your application was not accepted. ${input.reason} You can correct it and apply again.`,
      },
      delivery,
    );
  }

  /**
   * Saves the message and hands it to the provider. Trying again uses the
   * same row, and never sends a message that already went out. `secret` is
   * sent but not saved. False: the provider will not take it.
   */
  private async send(
    message: SmsContent,
    { messageId, lastAttempt }: SmsDelivery,
    secret?: string,
  ): Promise<boolean> {
    const [created] = await this.db
      .insert(smsMessages)
      .values({
        ...message,
        id: messageId,
        body: secret ? message.body.replaceAll(secret, '***') : message.body,
        provider: this.provider.name,
        providerStatus: 'queued',
      })
      .onConflictDoNothing({ target: smsMessages.id })
      .returning({ id: smsMessages.id });
    if (!created) {
      const [row] = await this.db
        .select({ status: smsMessages.providerStatus })
        .from(smsMessages)
        .where(eq(smsMessages.id, messageId))
        .limit(1);
      if (row?.status !== 'queued') return true;
    }
    try {
      const result = await this.provider.send({
        to: message.phone,
        text: message.body,
      });
      await this.update(messageId, {
        providerStatus: result.status,
        providerMessageId: result.messageId,
        error: null,
      });
      return true;
    } catch (error) {
      const final = lastAttempt || error instanceof SmsRejectedError;
      const reason = describeError(error).slice(0, 500);
      await this.update(messageId, {
        providerStatus: final ? 'failed' : 'queued',
        error: reason,
      });
      this.logger.warn(`SMS ${messageId} was not sent: ${reason}`);
      // The queue tries again.
      if (!final) throw error;
      return false;
    }
  }

  private async update(
    id: string,
    values: Partial<typeof smsMessages.$inferInsert>,
  ) {
    await this.db.update(smsMessages).set(values).where(eq(smsMessages.id, id));
  }

  private async currentShipment(orderId: string) {
    const [row] = await this.db
      .select()
      .from(shipments)
      .where(and(eq(shipments.orderId, orderId), eq(shipments.isCurrent, true)))
      .limit(1);
    return row ?? null;
  }

  private async findRequest(id: string) {
    const [row] = await this.db
      .select()
      .from(deliveryRequests)
      .where(eq(deliveryRequests.id, id))
      .limit(1);
    return row ?? null;
  }

  private async settings() {
    const [row] = await this.db.select().from(storeSettings).limit(1);
    return row ?? null;
  }
}

function orderCount(count: number): string {
  return count === 1 ? '1 order' : `${count} orders`;
}

/** The `{payment}` part of the order text: what the customer has to do next. */
export function paymentLine(
  order: Pick<
    typeof orders.$inferSelect,
    'paymentTiming' | 'paymentStatus' | 'reservationExpiresAt'
  >,
  now = Date.now(),
): string {
  if (order.paymentStatus === 'success') return 'Your payment is received.';
  if (order.paymentTiming === 'post') return 'Pay when you receive it.';
  if (order.paymentStatus === 'awaiting_verification') {
    return 'We are checking your payment.';
  }
  const minutes = Math.floor(
    ((order.reservationExpiresAt?.getTime() ?? 0) - now) / 60_000,
  );
  if (minutes <= 0) return 'Open your order to see its payment status.';
  // The text goes out seconds after checkout, so 5 h 59 min reads as 6 hours.
  const hours = Math.round(minutes / 60);
  const left =
    minutes >= 90
      ? `${hours} hours`
      : minutes >= 55
        ? '1 hour'
        : `${minutes} minutes`;
  return `Pay within ${left} to keep your items.`;
}
