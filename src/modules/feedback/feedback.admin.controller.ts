import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Query,
  Req,
} from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { getClientInfo } from '../../common/http/client-info.js';
import { UuidParam } from '../cart/dto/uuid.param.js';
import { StaffAuth } from '../identity/access/access.decorators.js';
import type { StaffPrincipal } from '../identity/access/access.types.js';
import { CurrentStaff } from '../identity/access/current-principal.decorators.js';
import { PatchFeedbackBody } from './dto/feedback.body.js';
import { ListFeedbackQuery } from './dto/list-feedback.query.js';
import { FeedbackService } from './feedback.service.js';

@Controller('admin/feedback')
export class FeedbackAdminController {
  constructor(private readonly feedback: FeedbackService) {}

  /**
   * List customer feedback.
   *
   * With counts per status and the average rating.
   */
  @Get()
  @StaffAuth('feedback.manage')
  list(@Query({ schema: ListFeedbackQuery }) query: ListFeedbackQuery) {
    return this.feedback.list(query);
  }

  /**
   * See the photo of a feedback.
   *
   * A link that works for two minutes.
   */
  @Get(':id/photo')
  @StaffAuth('feedback.manage')
  photo(@Param('id', { schema: UuidParam }) id: string) {
    return this.feedback.photo(id);
  }

  /** Set status or note. */
  @Patch(':id')
  @StaffAuth('feedback.manage')
  patch(
    @Param('id', { schema: UuidParam }) id: string,
    @Body({ schema: PatchFeedbackBody }) body: PatchFeedbackBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.feedback.patch(id, body, {
      staffUserId: staff.staffId,
      ip: getClientInfo(request).ip,
    });
  }
}
