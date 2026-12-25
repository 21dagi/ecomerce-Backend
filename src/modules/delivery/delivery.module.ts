import { Module } from '@nestjs/common';
import { CouriersAdminController } from './couriers.admin.controller.js';
import { CouriersRepository } from './couriers.repository.js';
import { CouriersService } from './couriers.service.js';
import { DeliveryCache } from './delivery.cache.js';
import { DeliveryPublicController } from './delivery.public.controller.js';
import { DeliveryRepository } from './delivery.repository.js';
import { DeliveryService } from './delivery.service.js';
import { ZonesAdminController } from './zones.admin.controller.js';
import { ZonesAdminService } from './zones.admin.service.js';

/** Delivery zones and couriers. */
@Module({
  controllers: [
    DeliveryPublicController,
    CouriersAdminController,
    ZonesAdminController,
  ],
  providers: [
    DeliveryCache,
    DeliveryRepository,
    DeliveryService,
    ZonesAdminService,
    CouriersRepository,
    CouriersService,
  ],
  exports: [DeliveryRepository],
})
export class DeliveryModule {}
