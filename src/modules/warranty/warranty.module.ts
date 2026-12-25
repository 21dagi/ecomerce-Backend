import { Module } from '@nestjs/common';
import { WarrantyAdminController } from './warranty.admin.controller.js';
import { WarrantyPublicController } from './warranty.public.controller.js';
import { WarrantyService } from './warranty.service.js';

/** Serial register and public warranty lookup. */
@Module({
  controllers: [WarrantyPublicController, WarrantyAdminController],
  providers: [WarrantyService],
})
export class WarrantyModule {}
