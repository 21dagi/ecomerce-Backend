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

  @Get()
  @Public()
  listStrip(@Query({ schema: HotDealsStripQuery }) query: HotDealsStripQuery) {
    return this.hotDeals.listStrip(query);
  }

  @Get('products')
  @Public()
  listProducts(
    @Query({ schema: HotDealsListQuery }) query: HotDealsListQuery,
  ) {
    return this.hotDeals.listProducts(query);
  }
}
