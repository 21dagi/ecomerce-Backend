import { Body, Controller, HttpCode, HttpStatus, Post, Req, Res } from '@nestjs/common';
import type { NodeRequest, NodeResponse } from '@nestjs/platform-node';
import { Public } from '../identity/access/access.decorators.js';
import { CampaignsService } from './campaigns.service.js';
import { CampaignVisitBody } from './dto/campaign.body.js';

@Controller('campaigns')
export class CampaignsPublicController {
  constructor(private readonly campaigns: CampaignsService) {}

  @Post('visit')
  @Public()
  @HttpCode(HttpStatus.OK)
  visit(
    @Body({ schema: CampaignVisitBody }) body: CampaignVisitBody,
    @Req() request: NodeRequest,
    @Res({ passthrough: true }) response: NodeResponse,
  ) {
    return this.campaigns.visit(request, response, body);
  }
}
