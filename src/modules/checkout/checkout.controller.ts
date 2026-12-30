import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { NodeRequest, NodeResponse } from '@nestjs/platform-node';
import { CartService } from '../cart/cart.service.js';
import { CustomerAuth } from '../identity/access/access.decorators.js';
import type { CustomerPrincipal } from '../identity/access/access.types.js';
import { CurrentCustomer } from '../identity/access/current-principal.decorators.js';
import { BuyNowItem } from '../stock-holds/dto/buy-now-item.js';
import { CheckoutService } from './checkout.service.js';
import { CheckoutBody } from './dto/checkout.body.js';

@Controller('checkout')
@CustomerAuth()
export class CheckoutController {
  constructor(
    private readonly checkout: CheckoutService,
    private readonly carts: CartService,
  ) {}

  /** What "Buy now" costs, in the shape of a cart. It saves nothing. */
  @Get('buy-now')
  buyNow(
    @Query({ schema: BuyNowItem }) item: BuyNowItem,
    @CurrentCustomer() customer: CustomerPrincipal,
  ) {
    return this.carts.priceBuyNow(customer.customerId, item);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  place(
    @Body({ schema: CheckoutBody }) body: CheckoutBody,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Req() request: NodeRequest,
    @Res({ passthrough: true }) response: NodeResponse,
  ) {
    return this.checkout.place(request, response, body, idempotencyKey);
  }
}
