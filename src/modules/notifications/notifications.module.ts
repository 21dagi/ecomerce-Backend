import { Module } from '@nestjs/common';
import { ENV } from '../../config/env.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { NotificationsAdminController } from './notifications.admin.controller.js';
import { NotificationsCustomerController } from './notifications.customer.controller.js';
import { NotificationsListeners } from './notifications.listeners.js';
import { NotificationsService } from './notifications.service.js';
import { SMS_PROVIDER } from './sms/sms-provider.js';
import { createSmsProvider } from './sms/sms-provider.factory.js';
import { SmsService } from './sms.service.js';

/** SMS log and header notifications. */
@Module({
  imports: [InventoryModule],
  controllers: [NotificationsAdminController, NotificationsCustomerController],
  providers: [
    {
      provide: SMS_PROVIDER,
      inject: [ENV],
      useFactory: createSmsProvider,
    },
    SmsService,
    NotificationsService,
    NotificationsListeners,
  ],
  exports: [SmsService, NotificationsService],
})
export class NotificationsModule {}

