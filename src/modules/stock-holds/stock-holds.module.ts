import { Module } from '@nestjs/common';
import { InventoryModule } from '../inventory/inventory.module.js';
import { StockHoldAdminController } from './stock-hold.admin.controller.js';
import { StockHoldController } from './stock-hold.controller.js';
import { StockHoldRepository } from './stock-hold.repository.js';
import { StockHoldService } from './stock-hold.service.js';

/** Units kept for a buyer between "Checkout" and a confirmed order. */
@Module({
  imports: [InventoryModule],
  controllers: [StockHoldController, StockHoldAdminController],
  providers: [StockHoldRepository, StockHoldService],
  exports: [StockHoldService],
})
export class StockHoldsModule {}
