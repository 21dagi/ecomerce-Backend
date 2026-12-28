import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { getClientInfo } from '../../common/http/client-info.js';
import { UuidParam } from '../cart/dto/uuid.param.js';
import { StaffAuth } from '../identity/access/access.decorators.js';
import type { StaffPrincipal } from '../identity/access/access.types.js';
import { CurrentStaff } from '../identity/access/current-principal.decorators.js';
import { ReasonBody } from '../orders/dto/reason.body.js';
import { DeliveryRequestsService } from './delivery-requests.service.js';
import {
  AssignableQuery,
  CreateRequestBody,
} from './dto/delivery-request.body.js';

@Controller('admin/delivery-requests')
export class DeliveryRequestsAdminController {
  constructor(private readonly requests: DeliveryRequestsService) {}

  @Get('drivers')
  @StaffAuth('orders.dispatch')
  assignable(@Query({ schema: AssignableQuery }) query: AssignableQuery) {
    return this.requests.assignable(query);
  }

  @Post()
  @StaffAuth('orders.dispatch')
  create(
    @Body({ schema: CreateRequestBody }) body: CreateRequestBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.requests.create(body, writeMeta(staff, request));
  }

  @Get(':id')
  @StaffAuth('orders.dispatch')
  get(@Param('id', { schema: UuidParam }) id: string) {
    return this.requests.get(id);
  }

  @Post(':id/resend')
  @StaffAuth('orders.dispatch')
  @HttpCode(HttpStatus.OK)
  resend(
    @Param('id', { schema: UuidParam }) id: string,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.requests.resend(id, writeMeta(staff, request));
  }

  /** The driver said yes on the phone. */
  @Post(':id/confirm')
  @StaffAuth('orders.dispatch')
  @HttpCode(HttpStatus.OK)
  confirm(
    @Param('id', { schema: UuidParam }) id: string,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.requests.confirmByPhone(id, writeMeta(staff, request));
  }

  @Post(':id/cancel')
  @StaffAuth('orders.dispatch')
  @HttpCode(HttpStatus.OK)
  cancel(
    @Param('id', { schema: UuidParam }) id: string,
    @Body({ schema: ReasonBody }) body: ReasonBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.requests.cancel(id, body.reason, writeMeta(staff, request));
  }
}

function writeMeta(staff: StaffPrincipal, request: NodeRequest) {
  return { staffUserId: staff.staffId, ip: getClientInfo(request).ip };
}
