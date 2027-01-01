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

  /**
   * What "Buy now" costs.
   *
   * One product in the shape of a cart. Saves nothing and leaves the cart
   * alone.
   */
  @Get('buy-now')
  buyNow(
    @Query({ schema: BuyNowItem }) item: BuyNowItem,
    @CurrentCustomer() customer: CustomerPrincipal,
  ) {
    return this.carts.priceBuyNow(customer.customerId, item);
  }

  /**
   * Place the order.
   *
   * Send exactly one of `placeId` (delivery to a place), `point` (delivery to
   * an exact location) or `zoneId` (collect in person). Without `buyNow` the
   * ticked cart lines are ordered. The server works out every price:
   * `expectedDeliveryFeeEtb` and `expectedItems` only say what the customer
   * saw, and 409 `DELIVERY_FEE_CHANGED` or `PRICE_CHANGED` says when that is
   * out of date.
   *
   * An order paid beforehand can be placed without `paymentMethod` and paid
   * from its own page, see **Payments**. With the same `Idempotency-Key`,
   * sending it twice makes one order.
   */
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
