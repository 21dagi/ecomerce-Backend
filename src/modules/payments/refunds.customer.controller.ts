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

  /**
   * Upload a photo for a refund.
   *
   * Answers a signed address. Send the file there with PUT, then send the
   * returned id in `photoIds`. 3 at most.
   */
  @Post('refunds/photos')
  @Throttle({ default: { limit: 12, ttl: 10 * MINUTE } })
  startPhoto(
    @Body({ schema: StartRefundPhotoBody }) body: StartRefundPhotoBody,
    @CurrentCustomer() customer: CustomerPrincipal,
  ) {
    return this.requests.startPhoto(body, customer.customerId);
  }

  /**
   * Ask for a refund.
   *
   * For a delivered order, within the refund days, for products that allow it.
   * `orderItemId` is an item's `id` in `GET /me/orders/{orderNumber}`. The
   * server works out the amount.
   */
  @Post('orders/:orderNumber/refunds')
  @Throttle({ default: { limit: 10, ttl: 10 * MINUTE } })
  request(
    @Param('orderNumber', { schema: OrderNumberParam }) orderNumber: string,
    @Body({ schema: CustomerRefundBody }) body: CustomerRefundBody,
    @CurrentCustomer() customer: CustomerPrincipal,
  ) {
    return this.requests.request(customer.customerId, orderNumber, body);
  }

  /**
   * Can I get a refund for this product.
   *
   * The newest order that still can be refunded, or null.
   */
  @Get('products/:id/refund')
  forProduct(
    @Param('id', { schema: UuidParam }) id: string,
    @CurrentCustomer() customer: CustomerPrincipal,
  ) {
    return this.requests.forProduct(customer.customerId, id);
  }
}
