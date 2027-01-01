import { Controller, Get, Param } from '@nestjs/common';
import { CustomerAuth } from '../identity/access/access.decorators.js';
import type { CustomerPrincipal } from '../identity/access/access.types.js';
import { CurrentCustomer } from '../identity/access/current-principal.decorators.js';
import { OrderNumberParam } from './dto/order-number.param.js';
import { OrdersReadService } from './orders-read.service.js';

@Controller('me/orders')
export class OrdersCustomerController {
  constructor(private readonly reads: OrdersReadService) {}

  /** List my orders. */
  @Get()
  @CustomerAuth()
  list(@CurrentCustomer() customer: CustomerPrincipal) {
    return this.reads.listCustomer(customer.customerId);
  }

  /**
   * Read one of my orders.
   *
   * With timeline, driver, and for each item whether it can still be refunded
   * or reviewed.
   */
  @Get(':orderNumber')
  @CustomerAuth()
  get(
    @CurrentCustomer() customer: CustomerPrincipal,
    @Param('orderNumber', { schema: OrderNumberParam }) orderNumber: string,
  ) {
    return this.reads.getCustomer(customer.customerId, orderNumber);
  }
}
