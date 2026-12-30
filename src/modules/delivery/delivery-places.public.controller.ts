import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../identity/access/access.decorators.js';
import { PointBody } from '../locations/dto/point.body.js';
import { MissedSearchesService } from '../locations/missed-searches.service.js';
import { NotFoundBody, SearchPlacesQuery } from './dto/pricing.body.js';
import { PricingService } from './pricing.service.js';

const MINUTE = 60_000;

@Controller('delivery/places')
export class DeliveryPlacesPublicController {
  constructor(
    private readonly pricing: PricingService,
    private readonly misses: MissedSearchesService,
  ) {}

  /** Ten places at a time, each with its distance and delivery fee. */
  @Get()
  @Public()
  search(@Query({ schema: SearchPlacesQuery }) query: SearchPlacesQuery) {
    return this.pricing.search(query.q, query.page);
  }

  /**
   * The customer's current location, with its price. A POST, so that where
   * people live does not end up in addresses and logs.
   */
  @Post('at')
  @Public()
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 20, ttl: MINUTE } })
  at(@Body({ schema: PointBody }) body: PointBody) {
    return this.pricing.priceAt(body);
  }

  /** Sent when a customer stops typing and nothing was found. */
  @Post('not-found')
  @Public()
  @HttpCode(HttpStatus.NO_CONTENT)
  @Throttle({ default: { limit: 20, ttl: MINUTE } })
  notFound(@Body({ schema: NotFoundBody }) body: NotFoundBody) {
    return this.misses.record(body.q);
  }
}
