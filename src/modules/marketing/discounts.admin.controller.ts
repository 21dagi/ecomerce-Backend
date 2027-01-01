import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { getClientInfo } from '../../common/http/client-info.js';
import { StaffAuth } from '../identity/access/access.decorators.js';
import type { StaffPrincipal } from '../identity/access/access.types.js';
import { CurrentStaff } from '../identity/access/current-principal.decorators.js';
import { UuidParam } from '../cart/dto/uuid.param.js';
import { DiscountsAdminService } from './discounts.admin.service.js';
import {
  PatchDiscountBody,
  UpsertDiscountBody,
} from './dto/upsert-discount.body.js';

@Controller('admin/discounts')
export class DiscountsAdminController {
  constructor(private readonly discounts: DiscountsAdminService) {}

  /** List discount codes. */
  @Get()
  @StaffAuth('discounts.write')
  list() {
    return this.discounts.list();
  }

  /** Who used a code. */
  @Get(':id/redemptions')
  @StaffAuth('discounts.write')
  redemptions(@Param('id', { schema: UuidParam }) id: string) {
    return this.discounts.listRedemptions(id);
  }

  /**
   * Create a discount code.
   *
   * `value` is a percentage or an amount in birr, by `kind`. A `usageLimit` of
   * 0 has no limit.
   */
  @Post()
  @StaffAuth('discounts.write')
  create(
    @Body({ schema: UpsertDiscountBody }) body: UpsertDiscountBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.discounts.create(body, {
      staffUserId: staff.staffId,
      ip: getClientInfo(request).ip,
    });
  }

  /**
   * Change a discount code.
   *
   * Only the fields you send are changed.
   */
  @Patch(':id')
  @StaffAuth('discounts.write')
  patch(
    @Param('id', { schema: UuidParam }) id: string,
    @Body({ schema: PatchDiscountBody }) body: PatchDiscountBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.discounts.patch(id, body, {
      staffUserId: staff.staffId,
      ip: getClientInfo(request).ip,
    });
  }

  /** Delete a discount code. */
  @Delete(':id')
  @StaffAuth('discounts.write')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @Param('id', { schema: UuidParam }) id: string,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    await this.discounts.remove(id, {
      staffUserId: staff.staffId,
      ip: getClientInfo(request).ip,
    });
  }
}
