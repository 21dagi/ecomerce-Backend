import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { getClientInfo } from '../../common/http/client-info.js';
import { UuidParam } from '../cart/dto/uuid.param.js';
import { StaffAuth } from '../identity/access/access.decorators.js';
import type { StaffPrincipal } from '../identity/access/access.types.js';
import { CurrentStaff } from '../identity/access/current-principal.decorators.js';
import { CompleteRefundBody, RejectRefundBody } from './dto/refund.body.js';
import { RefundsService } from './refunds.service.js';

@Controller('admin/refunds')
export class RefundsAdminController {
  constructor(private readonly refunds: RefundsService) {}

  /**
   * List refunds.
   *
   * With counts per step. The bank account is masked for staff who cannot
   * complete refunds.
   */
  @Get()
  @StaffAuth('orders.read')
  list(@CurrentStaff() staff: StaffPrincipal) {
    return this.refunds.list(staff.permissions.has('refunds.complete'));
  }

  /**
   * See the photos of a refund.
   *
   * Links that work for two minutes.
   */
  @Get(':id/photos')
  @StaffAuth('orders.read')
  photos(@Param('id', { schema: UuidParam }) id: string) {
    return this.refunds.photos(id);
  }

  /**
   * Accept a refund.
   *
   * Next, send the money and mark it as paid.
   */
  @Post(':id/accept')
  @StaffAuth('refunds.complete')
  @HttpCode(HttpStatus.OK)
  accept(
    @Param('id', { schema: UuidParam }) id: string,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.refunds.accept(id, meta(staff, request));
  }

  /**
   * Reject a refund.
   *
   * The customer sees the reason and can ask once more.
   */
  @Post(':id/reject')
  @StaffAuth('refunds.complete')
  @HttpCode(HttpStatus.OK)
  reject(
    @Param('id', { schema: UuidParam }) id: string,
    @Body({ schema: RejectRefundBody }) body: RejectRefundBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.refunds.reject(id, body.reason, meta(staff, request));
  }

  /**
   * Mark a refund as paid.
   *
   * After sending the money. `chapaRefundId` is the reference of the bank or
   * Chapa. `restock` puts the units back on sale.
   */
  @Post(':id/complete')
  @StaffAuth('refunds.complete')
  complete(
    @Param('id', { schema: UuidParam }) id: string,
    @Body({ schema: CompleteRefundBody }) body: CompleteRefundBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.refunds.complete(id, body, meta(staff, request));
  }
}

function meta(staff: StaffPrincipal, request: NodeRequest) {
  return { staffUserId: staff.staffId, ip: getClientInfo(request).ip };
}
