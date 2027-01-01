import {
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { NodeRequest, NodeResponse } from '@nestjs/platform-node';
import { Throttle } from '@nestjs/throttler';
import { UuidParam } from '../cart/dto/uuid.param.js';
import { Public } from '../identity/access/access.decorators.js';
import { ProductViewsService } from './product-views.service.js';
import { VisitorCookie } from './visitor.cookie.js';

@Controller()
export class ProductViewsPublicController {
  constructor(
    private readonly views: ProductViewsService,
    private readonly visitors: VisitorCookie,
  ) {}

  /**
   * Count a product view.
   *
   * One visitor counts once. Behind the "viewers" number on product cards.
   */
  @Post('products/:id/view')
  @Public()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @HttpCode(HttpStatus.NO_CONTENT)
  view(
    @Param('id', { schema: UuidParam }) id: string,
    @Req() request: NodeRequest,
    @Res({ passthrough: true }) response: NodeResponse,
  ): Promise<void> {
    return this.views.record(id, this.visitors.resolve(request, response));
  }
}
