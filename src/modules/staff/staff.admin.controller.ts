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
import { CreateStaffBody, PatchStaffBody } from './dto/staff.body.js';
import { StaffAdminService } from './staff.service.js';

@Controller('admin/staff')
export class StaffAdminController {
  constructor(private readonly staff: StaffAdminService) {}

  /** List staff. */
  @Get()
  @StaffAuth('staff.manage')
  list() {
    return this.staff.list();
  }

  /**
   * Create a staff account.
   *
   * Roles: `SUPER_ADMIN` everything, `CATALOG` products and ads, `FINANCE`
   * payments and reports, `DISPATCH` packing, drivers and delivery.
   */
  @Post()
  @StaffAuth('staff.manage')
  create(
    @Body({ schema: CreateStaffBody }) body: CreateStaffBody,
    @CurrentStaff() actor: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.staff.create(body, {
      staffUserId: actor.staffId,
      ip: getClientInfo(request).ip,
    });
  }

  /**
   * Change a staff account.
   *
   * Only the fields you send are changed. A new password or `active: false`
   * signs them out everywhere.
   */
  @Patch(':id')
  @StaffAuth('staff.manage')
  patch(
    @Param('id', { schema: UuidParam }) id: string,
    @Body({ schema: PatchStaffBody }) body: PatchStaffBody,
    @CurrentStaff() actor: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.staff.patch(id, body, {
      staffUserId: actor.staffId,
      ip: getClientInfo(request).ip,
    });
  }

  /**
   * Disable a staff account.
   *
   * Signs them out everywhere. The account stays, so the history keeps its
   * name. You cannot disable your own.
   */
  @Delete(':id')
  @StaffAuth('staff.manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @Param('id', { schema: UuidParam }) id: string,
    @CurrentStaff() actor: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    await this.staff.remove(id, {
      staffUserId: actor.staffId,
      ip: getClientInfo(request).ip,
    });
  }
}
