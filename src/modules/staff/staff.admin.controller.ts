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

  @Get()
  @StaffAuth('staff.manage')
  list() {
    return this.staff.list();
  }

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
