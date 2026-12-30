import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { UuidParam } from '../cart/dto/uuid.param.js';
import { CustomerAuth } from '../identity/access/access.decorators.js';
import type { CustomerPrincipal } from '../identity/access/access.types.js';
import { CurrentCustomer } from '../identity/access/current-principal.decorators.js';
import { CustomerPlacesService } from './customer-places.service.js';
import { SavedPlaceBody } from './dto/saved-place.body.js';

const WRITES = { default: { limit: 30, ttl: 60_000 } };

/** Every answer is the whole list, so the page never has to guess. */
@Controller('me/places')
@CustomerAuth()
export class CustomerPlacesController {
  constructor(private readonly places: CustomerPlacesService) {}

  @Get()
  list(@CurrentCustomer() customer: CustomerPrincipal) {
    return this.places.list(customer.customerId);
  }

  @Post()
  @Throttle(WRITES)
  create(
    @Body({ schema: SavedPlaceBody }) body: SavedPlaceBody,
    @CurrentCustomer() customer: CustomerPrincipal,
  ) {
    return this.places.create(customer.customerId, body);
  }

  @Put(':id')
  @Throttle(WRITES)
  update(
    @Param('id', { schema: UuidParam }) id: string,
    @Body({ schema: SavedPlaceBody }) body: SavedPlaceBody,
    @CurrentCustomer() customer: CustomerPrincipal,
  ) {
    return this.places.update(customer.customerId, id, body);
  }

  @Delete(':id')
  @Throttle(WRITES)
  remove(
    @Param('id', { schema: UuidParam }) id: string,
    @CurrentCustomer() customer: CustomerPrincipal,
  ) {
    return this.places.remove(customer.customerId, id);
  }
}
