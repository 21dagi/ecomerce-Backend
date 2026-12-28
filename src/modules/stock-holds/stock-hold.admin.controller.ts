import { Controller, Delete, Get, Param, Req } from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { getClientInfo } from '../../common/http/client-info.js';
import { StaffAuth } from '../identity/access/access.decorators.js';
import type { StaffPrincipal } from '../identity/access/access.types.js';
import { CurrentStaff } from '../identity/access/current-principal.decorators.js';
import { CustomerIdParam } from './dto/customer-id.param.js';
import { StockHoldService } from './stock-hold.service.js';

@Controller('admin/inventory/holds')
export class StockHoldAdminController {
  constructor(private readonly holds: StockHoldService) {}

  @Get()
  @StaffAuth('products.read')
  list() {
    return this.holds.listActive();
  }

  /** Only checkout holds. Units of an order are freed by cancelling the order. */
  @Delete(':customerId')
  @StaffAuth('inventory.adjust')
  async release(
    @Param('customerId', { schema: CustomerIdParam }) customerId: string,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    const units = await this.holds.release(customerId, {
      staffUserId: staff.staffId,
      ip: getClientInfo(request).ip,
    });
    return { units };
  }
}
