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
import { AdsService } from './ads.service.js';
import {
  PatchAdBody,
  ReorderAdsBody,
  UpsertAdBody,
} from './dto/upsert-ad.body.js';

@Controller('admin/ads')
export class AdsAdminController {
  constructor(private readonly ads: AdsService) {}

  @Get()
  @StaffAuth('ads.write')
  list() {
    return this.ads.listAdmin();
  }

  @Post()
  @StaffAuth('ads.write')
  create(
    @Body({ schema: UpsertAdBody }) body: UpsertAdBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.ads.create(body, meta(staff, request));
  }

  @Post('reorder')
  @StaffAuth('ads.write')
  reorder(
    @Body({ schema: ReorderAdsBody }) body: ReorderAdsBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.ads.reorder(body.ids, meta(staff, request));
  }

  @Post(':id/duplicate')
  @StaffAuth('ads.write')
  duplicate(
    @Param('id', { schema: UuidParam }) id: string,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.ads.duplicate(id, meta(staff, request));
  }

  @Patch(':id')
  @StaffAuth('ads.write')
  patch(
    @Param('id', { schema: UuidParam }) id: string,
    @Body({ schema: PatchAdBody }) body: PatchAdBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.ads.patch(id, body, meta(staff, request));
  }

  @Delete(':id')
  @StaffAuth('ads.write')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @Param('id', { schema: UuidParam }) id: string,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    await this.ads.remove(id, meta(staff, request));
  }
}

function meta(staff: StaffPrincipal, request: NodeRequest) {
  return { staffUserId: staff.staffId, ip: getClientInfo(request).ip };
}
