import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CustomerAuth } from '../identity/access/access.decorators.js';
import type { CustomerPrincipal } from '../identity/access/access.types.js';
import { CurrentCustomer } from '../identity/access/current-principal.decorators.js';
import { BeginHoldBody } from './dto/begin-hold.body.js';
import { StockHoldService } from './stock-hold.service.js';

const MINUTE = 60_000;

@Controller('checkout/hold')
@CustomerAuth()
export class StockHoldController {
  constructor(private readonly holds: StockHoldService) {}

  @Get()
  get(@CurrentCustomer() customer: CustomerPrincipal) {
    return this.holds.get(customer.customerId);
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 30, ttl: MINUTE } })
  begin(
    @Body({ schema: BeginHoldBody }) body: BeginHoldBody,
    @CurrentCustomer() customer: CustomerPrincipal,
  ) {
    return this.holds.begin(customer.customerId, body);
  }

  @Delete()
  async release(@CurrentCustomer() customer: CustomerPrincipal) {
    await this.holds.release(customer.customerId);
    return { hold: null };
  }
}
