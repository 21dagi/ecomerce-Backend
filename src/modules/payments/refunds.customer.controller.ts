import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { UuidParam } from '../cart/dto/uuid.param.js';
import { CustomerAuth } from '../identity/access/access.decorators.js';
import type { CustomerPrincipal } from '../identity/access/access.types.js';
import { CurrentCustomer } from '../identity/access/current-principal.decorators.js';
import { OrderNumberParam } from '../orders/dto/order-number.param.js';
import { CustomerRefundBody, StartRefundPhotoBody } from './dto/refund.body.js';
import { RefundRequestsService } from './refund-requests.service.js';

const MINUTE = 60_000;

@Controller('me')
@CustomerAuth()
export class RefundsCustomerController {
  constructor(private readonly requests: RefundRequestsService) {}

  /** Signed PUT URL. Send the returned id in `photoIds` with the request. */
  @Post('refunds/photos')
  @Throttle({ default: { limit: 12, ttl: 10 * MINUTE } })
  startPhoto(
    @Body({ schema: StartRefundPhotoBody }) body: StartRefundPhotoBody,
    @CurrentCustomer() customer: CustomerPrincipal,
  ) {
    return this.requests.startPhoto(body, customer.customerId);
  }

  @Post('orders/:orderNumber/refunds')
  @Throttle({ default: { limit: 10, ttl: 10 * MINUTE } })
  request(
    @Param('orderNumber', { schema: OrderNumberParam }) orderNumber: string,
    @Body({ schema: CustomerRefundBody }) body: CustomerRefundBody,
    @CurrentCustomer() customer: CustomerPrincipal,
  ) {
    return this.requests.request(customer.customerId, orderNumber, body);
  }

  @Get('products/:id/refund')
  forProduct(
    @Param('id', { schema: UuidParam }) id: string,
    @CurrentCustomer() customer: CustomerPrincipal,
  ) {
    return this.requests.forProduct(customer.customerId, id);
  }
}
