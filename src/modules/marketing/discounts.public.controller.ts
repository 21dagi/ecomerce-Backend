import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { NodeRequest, NodeResponse } from '@nestjs/platform-node';
import { CustomerAuth } from '../identity/access/access.decorators.js';
import { DiscountsService } from './discounts.service.js';
import { PreviewDiscountBody } from './dto/preview-discount.body.js';

@Controller('discounts')
export class DiscountsPublicController {
  constructor(private readonly discounts: DiscountsService) {}

  /**
   * Check a discount code.
   *
   * Against the ticked cart lines, or against `buyNow`. It does not use the
   * code up.
   */
  @Post('preview')
  @CustomerAuth()
  @HttpCode(HttpStatus.OK)
  preview(
    @Body({ schema: PreviewDiscountBody }) body: PreviewDiscountBody,
    @Req() request: NodeRequest,
    @Res({ passthrough: true }) response: NodeResponse,
  ) {
    return this.discounts.preview(request, response, body);
  }
}
