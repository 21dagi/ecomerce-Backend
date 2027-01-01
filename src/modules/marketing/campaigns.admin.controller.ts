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
import { CampaignsService } from './campaigns.service.js';
import { PatchCampaignBody, UpsertCampaignBody } from './dto/campaign.body.js';

@Controller('admin/campaigns')
export class CampaignsAdminController {
  constructor(private readonly campaigns: CampaignsService) {}

  /**
   * List campaigns.
   *
   * With visits, orders and sales.
   */
  @Get()
  @StaffAuth('campaigns.write')
  list() {
    return this.campaigns.listAdmin();
  }

  /**
   * Create a campaign.
   *
   * 409 when the code exists.
   */
  @Post()
  @StaffAuth('campaigns.write')
  create(
    @Body({ schema: UpsertCampaignBody }) body: UpsertCampaignBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.campaigns.create(body, {
      staffUserId: staff.staffId,
      ip: getClientInfo(request).ip,
    });
  }

  /**
   * Change a campaign.
   *
   * Only the fields you send are changed.
   */
  @Patch(':id')
  @StaffAuth('campaigns.write')
  patch(
    @Param('id', { schema: UuidParam }) id: string,
    @Body({ schema: PatchCampaignBody }) body: PatchCampaignBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.campaigns.patch(id, body, {
      staffUserId: staff.staffId,
      ip: getClientInfo(request).ip,
    });
  }

  /** Delete a campaign. */
  @Delete(':id')
  @StaffAuth('campaigns.write')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @Param('id', { schema: UuidParam }) id: string,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    await this.campaigns.remove(id, {
      staffUserId: staff.staffId,
      ip: getClientInfo(request).ip,
    });
  }
}
