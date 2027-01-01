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
import { PatchZoneBody, UpsertZoneBody } from './dto/upsert-zone.body.js';
import { ZonesAdminService } from './zones.admin.service.js';

@Controller('admin/zones')
export class ZonesAdminController {
  constructor(private readonly zones: ZonesAdminService) {}

  /** List collection points. */
  @Get()
  @StaffAuth('zones.write')
  list() {
    return this.zones.list();
  }

  /** Create a collection point. */
  @Post()
  @StaffAuth('zones.write')
  create(
    @Body({ schema: UpsertZoneBody }) body: UpsertZoneBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.zones.create(body, {
      staffUserId: staff.staffId,
      ip: getClientInfo(request).ip,
    });
  }

  /**
   * Change a collection point.
   *
   * Only the fields you send are changed.
   */
  @Patch(':id')
  @StaffAuth('zones.write')
  patch(
    @Param('id', { schema: UuidParam }) id: string,
    @Body({ schema: PatchZoneBody }) body: PatchZoneBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.zones.patch(id, body, {
      staffUserId: staff.staffId,
      ip: getClientInfo(request).ip,
    });
  }

  /** Delete a collection point. */
  @Delete(':id')
  @StaffAuth('zones.write')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @Param('id', { schema: UuidParam }) id: string,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    await this.zones.remove(id, {
      staffUserId: staff.staffId,
      ip: getClientInfo(request).ip,
    });
  }
}
