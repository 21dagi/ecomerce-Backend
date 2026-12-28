import { Module } from '@nestjs/common';
import { DeliveryCache } from './delivery.cache.js';
import { DeliveryPublicController } from './delivery.public.controller.js';
import { DeliveryRepository } from './delivery.repository.js';
import { DeliveryService } from './delivery.service.js';
import { ZonesAdminController } from './zones.admin.controller.js';
import { ZonesAdminService } from './zones.admin.service.js';

/** Delivery zones and fees. Drivers are in `modules/drivers`. */
@Module({
  controllers: [DeliveryPublicController, ZonesAdminController],
  providers: [
    DeliveryCache,
    DeliveryRepository,
    DeliveryService,
    ZonesAdminService,
  ],
  exports: [DeliveryRepository],
})
export class DeliveryModule {}
