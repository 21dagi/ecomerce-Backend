import { Body, Controller, Get, Param, Patch, Req } from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { getClientInfo } from '../../common/http/client-info.js';
import { StaffAuth } from '../identity/access/access.decorators.js';
import type { StaffPrincipal } from '../identity/access/access.types.js';
import { CurrentStaff } from '../identity/access/current-principal.decorators.js';
import { UuidParam } from '../cart/dto/uuid.param.js';
import { PatchReviewBody } from './dto/patch-review.body.js';
import { ReviewsService } from './reviews.service.js';

@Controller('admin/reviews')
export class ReviewsAdminController {
  constructor(private readonly reviews: ReviewsService) {}

  /**
   * List reviews.
   *
   * Hidden ones too.
   */
  @Get()
  @StaffAuth('reviews.moderate')
  list() {
    return this.reviews.listAdmin();
  }

  /** Publish or hide a review. */
  @Patch(':id')
  @StaffAuth('reviews.moderate')
  patch(
    @Param('id', { schema: UuidParam }) id: string,
    @Body({ schema: PatchReviewBody }) body: PatchReviewBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.reviews.patch(id, body, {
      staffUserId: staff.staffId,
      ip: getClientInfo(request).ip,
    });
  }
}
