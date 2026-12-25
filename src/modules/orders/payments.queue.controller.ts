import { Controller, Get } from '@nestjs/common';
import { StaffAuth } from '../identity/access/access.decorators.js';
import { OrdersReadService } from './orders-read.service.js';

@Controller('admin/payments')
export class PaymentsQueueController {
  constructor(private readonly reads: OrdersReadService) {}

  @Get()
  @StaffAuth('payments.read')
  list() {
    return this.reads.listAdmin();
  }
}
