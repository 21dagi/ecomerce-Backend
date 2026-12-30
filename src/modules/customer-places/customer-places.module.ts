import { Module } from '@nestjs/common';
import { DeliveryModule } from '../delivery/delivery.module.js';
import { CustomerPlacesController } from './customer-places.controller.js';
import { CustomerPlacesRepository } from './customer-places.repository.js';
import { CustomerPlacesService } from './customer-places.service.js';

/** Delivery places a customer saved or used before. */
@Module({
  imports: [DeliveryModule],
  controllers: [CustomerPlacesController],
  providers: [CustomerPlacesRepository, CustomerPlacesService],
})
export class CustomerPlacesModule {}
