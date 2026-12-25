import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import { ENV } from '../../config/env.js';
import type { Env } from '../../config/env.schema.js';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import {
  orders,
  shipments,
  smsMessages,
  storeSettings,
} from '../../database/schema/index.js';

export type SmsKind = 'order_placed' | 'payment_confirmed' | 'dispatched';

@Injectable()
export class SmsService {
  private readonly logger = new Logger(SmsService.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async sendForOrder(orderId: string, kind: SmsKind): Promise<void> {
    const [order] = await this.db
      .select()
      .from(orders)
      .where(eq(orders.id, orderId))
      .limit(1);
    if (!order) return;

    const existing = await this.db
      .select()
      .from(smsMessages)
      .where(eq(smsMessages.orderId, orderId));
    if (existing.some((row) => row.templateKind === kind)) return;

    const [settings] = await this.db.select().from(storeSettings).limit(1);
    const template =
      kind === 'order_placed'
        ? (settings?.orderSms ??
          'Gibe: order {order} received. We will confirm your Chapa payment shortly.')
        : kind === 'payment_confirmed'
          ? (settings?.paymentSms ??
            'Gibe: payment for order {order} is confirmed. Thank you.')
          : (settings?.dispatchSms ??
            'Gibe: order {order} is on the way with {courier}, {phone}.');

    let courier = '';
    let courierPhone = '';
    if (kind === 'dispatched') {
      const [shipment] = await this.db
        .select()
        .from(shipments)
        .where(and(eq(shipments.orderId, orderId), eq(shipments.isCurrent, true)))
        .orderBy(desc(shipments.createdAt))
        .limit(1);
      courier = shipment?.courierName ?? '';
      courierPhone = shipment?.courierPhone ?? '';
    }

    const body = template
      .replaceAll('{order}', order.orderNumber)
      .replaceAll('{courier}', courier)
      .replaceAll('{phone}', courierPhone);
    const provider = this.env.SMS_PROVIDER ?? settings?.smsProvider ?? 'log';

    if (!this.env.SMS_API_KEY) {
      this.logger.log(`SMS skipped (no SMS_API_KEY) to ${order.phone}: ${body}`);
    }

    await this.db.insert(smsMessages).values({
      orderId: order.id,
      phone: order.phone,
      templateKind: kind,
      body,
      provider,
      providerStatus: this.env.SMS_API_KEY ? 'queued' : 'logged',
      error: this.env.SMS_API_KEY ? null : 'SMS_API_KEY is not set',
    });
  }
}
