import { Module } from '@nestjs/common';
import { LocationsModule } from '../locations/locations.module.js';
import { DeliveryCache } from './delivery.cache.js';
import { DeliveryPlacesPublicController } from './delivery-places.public.controller.js';
import { DeliveryPublicController } from './delivery.public.controller.js';
import { DeliveryRepository } from './delivery.repository.js';
import { DeliveryService } from './delivery.service.js';
import { DestinationService } from './destination.service.js';
import { PricingAdminController } from './pricing.admin.controller.js';
import { PricingService } from './pricing.service.js';
import { ZonesAdminController } from './zones.admin.controller.js';
import { ZonesAdminService } from './zones.admin.service.js';

/** Prices by distance, and collection points. Drivers are in `modules/drivers`. */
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
    DestinationService,
    PricingService,
    ZonesAdminService,
  ],
  exports: [DestinationService, PricingService],
})
export class DeliveryModule {}
