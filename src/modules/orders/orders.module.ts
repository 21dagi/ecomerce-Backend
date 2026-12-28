import { Module } from '@nestjs/common';
import { DeliveryRequestsModule } from '../delivery-requests/delivery-requests.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { PaymentsModule } from '../payments/payments.module.js';
import { OrdersAdminController } from './orders.admin.controller.js';
import { OrdersCustomerController } from './orders.customer.controller.js';
import { OrdersPublicController } from './orders.public.controller.js';
import { OrdersReadService } from './orders-read.service.js';
import { OrdersRepository } from './orders.repository.js';
import { OrdersService } from './orders.service.js';
import { PaymentsQueueController } from './payments.queue.controller.js';

/** Stage changes, dispatch, tracking, events, and payment receipts. */
@Module({
  imports: [
    PaymentsModule,
    InventoryModule,
    IdentityModule,
    DeliveryRequestsModule,
  ],
  controllers: [
    OrdersPublicController,
    OrdersCustomerController,
    OrdersAdminController,
    PaymentsQueueController,
  ],
  providers: [OrdersRepository, OrdersReadService, OrdersService],
  exports: [OrdersReadService, OrdersRepository],
})
export class OrdersModule {}
