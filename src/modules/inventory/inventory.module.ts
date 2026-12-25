import { Module } from '@nestjs/common';
import { InventoryAdminController } from './inventory.admin.controller.js';
import { InventoryListeners } from './inventory.listeners.js';
import { InventoryRepository } from './inventory.repository.js';
import { InventoryService } from './inventory.service.js';

/** Stock adjustments, movements, and later reservations. */
@Module({
  controllers: [InventoryAdminController],
  providers: [InventoryRepository, InventoryService, InventoryListeners],
  exports: [InventoryService, InventoryRepository],
})
export class InventoryModule {}
