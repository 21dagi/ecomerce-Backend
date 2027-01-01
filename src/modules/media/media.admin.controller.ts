import { Body, Controller, Param, Post, Req } from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { getClientInfo } from '../../common/http/client-info.js';
import { StaffAuth } from '../identity/access/access.decorators.js';
import type { StaffPrincipal } from '../identity/access/access.types.js';
import { CurrentStaff } from '../identity/access/current-principal.decorators.js';
import { StartUploadBody } from './dto/start-upload.body.js';
import { UuidParam } from './dto/uuid.param.js';
import { MediaService } from './media.service.js';

@Controller('admin/media')
export class MediaAdminController {
  constructor(private readonly media: MediaService) {}

  /**
   * 1. Ask for an upload address.
   *
   * Send the picture to the returned address with PUT, then confirm it. The
   * file goes straight to storage and not through this API.
   */
  @Post('uploads')
  @StaffAuth('media.upload')
  start(
    @Body({ schema: StartUploadBody }) body: StartUploadBody,
    @CurrentStaff() staff: StaffPrincipal,
  ) {
    return this.media.startUpload(body, staff);
  }

  /**
   * 1. Ask for an upload address (old path).
   *
   * The same as `POST /admin/media/uploads`.
   */
  @Post()
  @StaffAuth('media.upload')
  startAlias(
    @Body({ schema: StartUploadBody }) body: StartUploadBody,
    @CurrentStaff() staff: StaffPrincipal,
  ) {
    return this.media.startUpload(body, staff);
  }

  /**
   * 2. Confirm the upload.
   *
   * Checks the file. Then its id can be used as `mediaId`, `logoMediaId` or
   * `imageMediaId`.
   */
  @Post(':id/confirm')
  @StaffAuth('media.upload')
  confirm(
    @Param('id', { schema: UuidParam }) id: UuidParam,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.media.confirm(id, staff, getClientInfo(request).ip);
  }
}
