import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { writeAudit } from '../../common/audit/write-audit.js';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import { ENV } from '../../config/env.js';
import type { Env } from '../../config/env.schema.js';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import { storeSettings } from '../../database/schema/index.js';
import type { StaffWriteMeta } from '../orders/orders.types.js';
import type { PatchSettingsBody } from './dto/settings.body.js';
import { eq } from 'drizzle-orm';

@Injectable()
export class SettingsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async get() {
    const row = await this.require();
    return {
      settings: mapSettings(row),
      /** Set in the environment. Shown so staff can see what drivers get. */
      driverLinkUrl: this.env.DRIVER_LINK_URL,
    };
  }

  async publicGet() {
    const row = await this.require();
    return {
      settings: {
        storeName: row.storeName,
        supportEmail: row.supportEmail,
        supportPhone: row.supportPhone,
        storeAddress: row.storeAddress,
        pickupNote: row.pickupNote,
        telegram: row.telegramUrl ?? '',
        whatsapp: row.whatsappUrl ?? '',
      },
    };
  }

  async patch(body: PatchSettingsBody, meta: StaffWriteMeta) {
    const existing = await this.require();
    const [row] = await this.db.transaction(async (tx) => {
      const updated = await tx
        .update(storeSettings)
        .set({
          ...(body.storeName !== undefined
            ? { storeName: body.storeName }
            : {}),
          ...(body.supportEmail !== undefined
            ? { supportEmail: body.supportEmail }
            : {}),
          ...(body.supportPhone !== undefined
            ? { supportPhone: body.supportPhone }
            : {}),
          ...(body.storeAddress !== undefined
            ? { storeAddress: body.storeAddress }
            : {}),
          ...(body.pickupNote !== undefined
            ? { pickupNote: body.pickupNote }
            : {}),
          ...(body.smsProvider !== undefined
            ? { smsProvider: body.smsProvider }
            : {}),
          ...(body.orderSms !== undefined ? { orderSms: body.orderSms } : {}),
          ...(body.paymentSms !== undefined
            ? { paymentSms: body.paymentSms }
            : {}),
          ...(body.dispatchSms !== undefined
            ? { dispatchSms: body.dispatchSms }
            : {}),
          ...(body.driverSms !== undefined
            ? { driverSms: body.driverSms }
            : {}),
          ...(body.driverResponseMinutes !== undefined
            ? { driverResponseMinutes: body.driverResponseMinutes }
            : {}),
          ...(body.pickupAddress !== undefined
            ? { pickupAddress: body.pickupAddress || null }
            : {}),
          ...(body.telegram !== undefined
            ? { telegramUrl: body.telegram || null }
            : {}),
          ...(body.whatsapp !== undefined
            ? { whatsappUrl: body.whatsapp || null }
            : {}),
          ...(body.reservationMinutes !== undefined
            ? { reservationMinutes: body.reservationMinutes }
            : {}),
          ...(body.checkoutHoldMinutes !== undefined
            ? { checkoutHoldMinutes: body.checkoutHoldMinutes }
            : {}),
          ...(body.maxUnpaidOrders !== undefined
            ? { maxUnpaidOrders: body.maxUnpaidOrders }
            : {}),
          ...(body.refundDays !== undefined
            ? { refundDays: body.refundDays }
            : {}),
          updatedBy: meta.staffUserId,
          updatedAt: new Date(),
        })
        .where(eq(storeSettings.id, existing.id))
        .returning();
      await writeAudit(tx, {
        staffUserId: meta.staffUserId,
        action: 'settings.update',
        entity: 'settings',
        entityId: existing.id,
        before: mapSettings(existing),
        after: updated[0] ? mapSettings(updated[0]) : null,
        ip: meta.ip,
      });
      return updated;
    });
    return { settings: mapSettings(row!) };
  }

  private async require() {
    const [row] = await this.db.select().from(storeSettings).limit(1);
    if (!row) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'Store settings have not been created.',
      );
    }
    return row;
  }
}

function mapSettings(row: typeof storeSettings.$inferSelect) {
  return {
    storeName: row.storeName,
    supportEmail: row.supportEmail,
    supportPhone: row.supportPhone,
    storeAddress: row.storeAddress,
    pickupNote: row.pickupNote,
    smsProvider: row.smsProvider,
    orderSms: row.orderSms,
    paymentSms: row.paymentSms,
    dispatchSms: row.dispatchSms,
    driverSms: row.driverSms,
    driverResponseMinutes: row.driverResponseMinutes,
    pickupAddress: row.pickupAddress ?? '',
    telegram: row.telegramUrl ?? '',
    whatsapp: row.whatsappUrl ?? '',
    reservationMinutes: row.reservationMinutes,
    checkoutHoldMinutes: row.checkoutHoldMinutes,
    maxUnpaidOrders: row.maxUnpaidOrders,
    refundDays: row.refundDays,
  };
}
