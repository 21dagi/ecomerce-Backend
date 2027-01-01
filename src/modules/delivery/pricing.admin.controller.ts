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

  /**
   * Read delivery prices.
   *
   * With the starting point and example places.
   */
  @Get('pricing')
  @StaffAuth('zones.write')
  get() {
    return this.pricing.get();
  }

  /**
   * Save delivery prices.
   *
   * Orders that were already placed keep their fee.
   */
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

  /**
   * Try delivery prices.
   *
   * What places would cost with these prices. Saves nothing.
   */
  @Post('pricing/preview')
  @StaffAuth('zones.write')
  @HttpCode(HttpStatus.OK)
  preview(@Body({ schema: PreviewBody }) body: PreviewBody) {
    return this.pricing.preview(body);
  }

  /**
   * Move the starting point.
   *
   * The distances to all places are measured again in the background. 400 when
   * no road is near.
   */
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
