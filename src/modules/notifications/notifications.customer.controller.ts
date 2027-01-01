import { Controller, Get, Param, Post } from '@nestjs/common';
import { CustomerAuth } from '../identity/access/access.decorators.js';
import type { CustomerPrincipal } from '../identity/access/access.types.js';
import { CurrentCustomer } from '../identity/access/current-principal.decorators.js';
import { UuidParam } from '../cart/dto/uuid.param.js';
import { NotificationsService } from './notifications.service.js';

@Controller('me/notifications')
export class NotificationsCustomerController {
  constructor(private readonly notifications: NotificationsService) {}

  /** List my notices. */
  @Get()
  @CustomerAuth()
  list(@CurrentCustomer() customer: CustomerPrincipal) {
    return this.notifications.listCustomer(customer.customerId);
  }

  /** Mark a notice as read. */
  @Post(':id/read')
  @CustomerAuth()
  read(
    @Param('id', { schema: UuidParam }) id: string,
    @CurrentCustomer() customer: CustomerPrincipal,
  ) {
    return this.notifications.markCustomerRead(customer.customerId, id);
  }
}
