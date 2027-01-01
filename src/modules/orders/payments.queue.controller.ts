import { Controller, Get } from '@nestjs/common';
import { StaffAuth } from '../identity/access/access.decorators.js';
import { OrdersReadService } from './orders-read.service.js';

@Controller('admin/payments')
export class PaymentsQueueController {
  constructor(private readonly reads: OrdersReadService) {}

  /**
   * List orders with their payments.
   *
   * The payment queue, with the checks that have to pass before confirming.
   */
  @Get()
  @StaffAuth('payments.read')
  list() {
    return this.reads.listAdmin();
  }
}
