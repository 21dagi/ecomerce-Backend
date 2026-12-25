import { Module } from '@nestjs/common';
import { InventoryModule } from '../inventory/inventory.module.js';
import { ReservationExpiryService } from '../inventory/reservation-expiry.service.js';
import { NotificationsAdminController } from './notifications.admin.controller.js';
import { NotificationsCustomerController } from './notifications.customer.controller.js';
import { NotificationsListeners } from './notifications.listeners.js';
import { NotificationsService } from './notifications.service.js';
import { SmsService } from './sms.service.js';

/** SMS log, reservation expiry, and header notifications. */
@Module({
  imports: [InventoryModule],
  controllers: [NotificationsAdminController, NotificationsCustomerController],
  providers: [
    SmsService,
    ReservationExpiryService,
    NotificationsService,
    NotificationsListeners,
  ],
  exports: [SmsService, ReservationExpiryService, NotificationsService],
})
export class NotificationsModule {}

