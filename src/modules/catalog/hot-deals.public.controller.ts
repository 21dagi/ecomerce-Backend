import { Controller, Get, Query } from '@nestjs/common';
import { Public } from '../identity/access/access.decorators.js';
import {
  HotDealsListQuery,
  HotDealsStripQuery,
} from './dto/hot-deals.query.js';
import { HotDealsService } from './hot-deals.service.js';

/** Storefront reads for discounted products in stock, newest discount first. */
@Controller('hot-deals')
export class HotDealsPublicController {
  constructor(private readonly hotDeals: HotDealsService) {}

  /**
   * Hot deals for the homepage.
   *
   * Discounted products in stock, newest discount first.
   */
  @Get()
  @Public()
  listStrip(@Query({ schema: HotDealsStripQuery }) query: HotDealsStripQuery) {
    return this.hotDeals.listStrip(query);
  }

  /**
   * All hot deals.
   *
   * Takes the same filters as `GET /products`.
   */
  @Get('products')
  @Public()
  listProducts(@Query({ schema: HotDealsListQuery }) query: HotDealsListQuery) {
    return this.hotDeals.listProducts(query);
  }
}
