import { Body, Controller, Get, Post, Req } from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { getClientInfo } from '../../common/http/client-info.js';
import { StaffAuth } from '../identity/access/access.decorators.js';
import type { StaffPrincipal } from '../identity/access/access.types.js';
import { CurrentStaff } from '../identity/access/current-principal.decorators.js';
import { AdjustStockBody } from './dto/adjust-stock.body.js';
import { InventoryService } from './inventory.service.js';

@Controller('admin/inventory')
export class InventoryAdminController {
  constructor(private readonly inventory: InventoryService) {}

  @Get('movements')
  @StaffAuth('products.read')
  listMovements() {
    return this.inventory.listMovements();
  }

  @Post('adjust')
  @StaffAuth('inventory.adjust')
  adjust(
    @Body({ schema: AdjustStockBody }) body: AdjustStockBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.inventory.adjust(body, {
      staffUserId: staff.staffId,
      ip: getClientInfo(request).ip,
    });
  }
}
