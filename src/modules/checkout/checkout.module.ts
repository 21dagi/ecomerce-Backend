import { Module } from '@nestjs/common';
import { CartModule } from '../cart/cart.module.js';
import { DeliveryModule } from '../delivery/delivery.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { MarketingModule } from '../marketing/marketing.module.js';
import { PaymentsModule } from '../payments/payments.module.js';
import { StockHoldsModule } from '../stock-holds/stock-holds.module.js';
import { CheckoutController } from './checkout.controller.js';
import { CheckoutIdempotency } from './checkout.idempotency.js';
import { CheckoutRepository } from './checkout.repository.js';
import { CheckoutService } from './checkout.service.js';

/** Re-price, reserve stock, persist the order, then start Chapa after commit. */
@Module({
  imports: [
    CartModule,
    DeliveryModule,
    InventoryModule,
    MarketingModule,
    PaymentsModule,
    StockHoldsModule,
  ],
  controllers: [CheckoutController],
  providers: [CheckoutRepository, CheckoutIdempotency, CheckoutService],
})
export class CheckoutModule {}
