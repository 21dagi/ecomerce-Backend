import { Module } from '@nestjs/common';
import { InventoryAdminController } from './inventory.admin.controller.js';
import { InventoryListeners } from './inventory.listeners.js';
import { InventoryRepository } from './inventory.repository.js';
import { InventoryService } from './inventory.service.js';
import { ProductHistoryRepository } from './product-history.repository.js';
import { ProductHistoryService } from './product-history.service.js';
import { ReservationExpiryService } from './reservation-expiry.service.js';
import { RestockAdminController } from './restock.admin.controller.js';
import { RestockRepository } from './restock.repository.js';
import { RestockService } from './restock.service.js';

/** Stock adjustments, restocks, product history, movements, holds and their expiry. */
@Module({
  controllers: [InventoryAdminController, RestockAdminController],
  providers: [
    InventoryRepository,
    InventoryService,
    InventoryListeners,
    ReservationExpiryService,
    RestockRepository,
    RestockService,
    ProductHistoryRepository,
    ProductHistoryService,
  ],
  exports: [InventoryService, InventoryRepository, ReservationExpiryService],
})
export class InventoryModule {}
