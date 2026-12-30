import { Module } from '@nestjs/common';
import { DistanceCalculatorService } from './distance-calculator.service.js';
import { MissedSearchesService } from './missed-searches.service.js';
import { OriginService } from './origin.service.js';
import { PlacesAdminController } from './places.admin.controller.js';
import { PlacesCache } from './places.cache.js';
import { PlacesRepository } from './places.repository.js';
import { PlacesService } from './places.service.js';
import { PointsService } from './points.service.js';
import { RoadDistanceClient } from './road-distance.client.js';

/**
 * Places, searching them, and how far they are. It knows nothing about prices
 * or orders, so finding the nearest driver can build on it later.
 */
@Module({
  controllers: [PlacesAdminController],
  providers: [
    DistanceCalculatorService,
    MissedSearchesService,
    OriginService,
    PlacesCache,
    PlacesRepository,
    PlacesService,
    PointsService,
    RoadDistanceClient,
  ],
  exports: [
    DistanceCalculatorService,
    MissedSearchesService,
    OriginService,
    PlacesService,
    PointsService,
  ],
})
export class LocationsModule {}
