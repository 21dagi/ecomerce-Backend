import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Put,
  Req,
} from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { getClientInfo } from '../../common/http/client-info.js';
import { StaffAuth } from '../identity/access/access.decorators.js';
import type { StaffPrincipal } from '../identity/access/access.types.js';
import { CurrentStaff } from '../identity/access/current-principal.decorators.js';
import { OriginBody, PreviewBody, PricingBody } from './dto/pricing.body.js';
import { PricingService } from './pricing.service.js';

@Controller('admin/delivery')
export class PricingAdminController {
  constructor(private readonly pricing: PricingService) {}

  @Get('pricing')
  @StaffAuth('zones.write')
  get() {
    return this.pricing.get();
  }

  @Put('pricing')
  @StaffAuth('zones.write')
  save(
    @Body({ schema: PricingBody }) body: PricingBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.pricing.save(body, {
      staffUserId: staff.staffId,
      ip: getClientInfo(request).ip,
    });
  }

  @Post('pricing/preview')
  @StaffAuth('zones.write')
  @HttpCode(HttpStatus.OK)
  preview(@Body({ schema: PreviewBody }) body: PreviewBody) {
    return this.pricing.preview(body);
  }

  @Put('origin')
  @StaffAuth('zones.write')
  changeOrigin(
    @Body({ schema: OriginBody }) body: OriginBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.pricing.changeOrigin(body, {
      staffUserId: staff.staffId,
      ip: getClientInfo(request).ip,
    });
  }
}
