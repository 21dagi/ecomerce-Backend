import { Body, Controller, Get, Param, Post, Req } from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { getClientInfo } from '../../common/http/client-info.js';
import { UuidParam } from '../cart/dto/uuid.param.js';
import { StaffAuth } from '../identity/access/access.decorators.js';
import type { StaffPrincipal } from '../identity/access/access.types.js';
import { CurrentStaff } from '../identity/access/current-principal.decorators.js';
import { CompleteRefundBody } from './dto/refund.body.js';
import { RefundsService } from './refunds.service.js';

@Controller('admin/refunds')
export class RefundsAdminController {
  constructor(private readonly refunds: RefundsService) {}

  @Get()
  @StaffAuth('orders.read')
  list() {
    return this.refunds.list();
  }

  @Post(':id/complete')
  @StaffAuth('refunds.complete')
  complete(
    @Param('id', { schema: UuidParam }) id: string,
    @Body({ schema: CompleteRefundBody }) body: CompleteRefundBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.refunds.complete(id, body.chapaRefundId, {
      staffUserId: staff.staffId,
      ip: getClientInfo(request).ip,
    });
  }
}
