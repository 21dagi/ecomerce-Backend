import { Module } from '@nestjs/common';
import { LocationsModule } from '../locations/locations.module.js';
import { DeliveryCache } from './delivery.cache.js';
import { DeliveryPlacesPublicController } from './delivery-places.public.controller.js';
import { DeliveryPublicController } from './delivery.public.controller.js';
import { DeliveryRepository } from './delivery.repository.js';
import { DeliveryService } from './delivery.service.js';
import { PricingAdminController } from './pricing.admin.controller.js';
import { PricingService } from './pricing.service.js';
import { ZonesAdminController } from './zones.admin.controller.js';
import { ZonesAdminService } from './zones.admin.service.js';

/** Delivery zones, and prices by distance. Drivers are in `modules/drivers`. */
@Module({
  imports: [LocationsModule],
  controllers: [
    DeliveryPublicController,
    DeliveryPlacesPublicController,
    PricingAdminController,
    ZonesAdminController,
  ],
  providers: [
    DeliveryCache,
    DeliveryRepository,
    DeliveryService,
    PricingService,
    ZonesAdminService,
  ],
  exports: [DeliveryRepository],
})
export class DeliveryModule {}
