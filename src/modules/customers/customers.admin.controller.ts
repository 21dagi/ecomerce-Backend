import { Body, Controller, Get, Param, Patch, Query, Req } from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { z } from 'zod';
import { getClientInfo } from '../../common/http/client-info.js';
import { StaffAuth } from '../identity/access/access.decorators.js';
import type { StaffPrincipal } from '../identity/access/access.types.js';
import { CurrentStaff } from '../identity/access/current-principal.decorators.js';
import { CustomersService } from './customers.service.js';
import { PatchCustomerBody } from './dto/patch-customer.body.js';

const CustomerKey = z.string().trim().min(1).max(80);

@Controller('admin/customers')
export class CustomersAdminController {
  constructor(private readonly customers: CustomersService) {}

  @Get()
  @StaffAuth('customers.read')
  list(@Query('q') q?: string) {
    return this.customers.list(q);
  }

  @Get(':id')
  @StaffAuth('customers.read')
  get(@Param('id', { schema: CustomerKey }) id: string) {
    return this.customers.get(id);
  }

  @Patch(':id')
  @StaffAuth('customers.write')
  patch(
    @Param('id', { schema: CustomerKey }) id: string,
    @Body({ schema: PatchCustomerBody }) body: PatchCustomerBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.customers.patch(id, body, {
      staffUserId: staff.staffId,
      ip: getClientInfo(request).ip,
    });
  }
}
