import { Body, Controller, Get, Patch, Req } from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { getClientInfo } from '../../common/http/client-info.js';
import { StaffAuth } from '../identity/access/access.decorators.js';
import type { StaffPrincipal } from '../identity/access/access.types.js';
import { CurrentStaff } from '../identity/access/current-principal.decorators.js';
import { PatchSettingsBody } from './dto/settings.body.js';
import { SettingsService } from './settings.service.js';

@Controller('admin/settings')
export class SettingsAdminController {
  constructor(private readonly settings: SettingsService) {}

  /** Read the store settings. */
  @Get()
  @StaffAuth('settings.write')
  get() {
    return this.settings.get();
  }

  /**
   * Change the store settings.
   *
   * Only the fields you send are changed. `driverSms` must contain `{link}`.
   */
  @Patch()
  @StaffAuth('settings.write')
  patch(
    @Body({ schema: PatchSettingsBody }) body: PatchSettingsBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.settings.patch(body, {
      staffUserId: staff.staffId,
      ip: getClientInfo(request).ip,
    });
  }
}
