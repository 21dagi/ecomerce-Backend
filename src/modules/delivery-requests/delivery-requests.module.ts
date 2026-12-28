import { Module } from '@nestjs/common';
import { DriversModule } from '../drivers/drivers.module.js';
import { DeliveryRequestsAdminController } from './delivery-requests.admin.controller.js';
import { DeliveryRequestsRepository } from './delivery-requests.repository.js';
import { DeliveryRequestsService } from './delivery-requests.service.js';
import { DriverLinkPublicController } from './driver-link.public.controller.js';
import { DriverLinkService } from './driver-link.service.js';
import { RequestCleanupService } from './request-cleanup.service.js';
import { RequestExpiryService } from './request-expiry.service.js';

/** Asking drivers to deliver packed orders, and their answers. */
@Module({
  imports: [DriversModule],
  controllers: [DeliveryRequestsAdminController, DriverLinkPublicController],
  providers: [
    DeliveryRequestsRepository,
    DeliveryRequestsService,
    DriverLinkService,
    RequestCleanupService,
    RequestExpiryService,
  ],
  exports: [
    DeliveryRequestsRepository,
    DeliveryRequestsService,
    RequestCleanupService,
    RequestExpiryService,
  ],
})
export class DeliveryRequestsModule {}
