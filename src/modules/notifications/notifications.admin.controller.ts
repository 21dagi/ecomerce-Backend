import { Controller, Get, Param, Post } from '@nestjs/common';
import { StaffAuth } from '../identity/access/access.decorators.js';
import type { StaffPrincipal } from '../identity/access/access.types.js';
import { CurrentStaff } from '../identity/access/current-principal.decorators.js';
import { UuidParam } from '../cart/dto/uuid.param.js';
import { NotificationsService } from './notifications.service.js';

@Controller('admin/notifications')
export class NotificationsAdminController {
  constructor(private readonly notifications: NotificationsService) {}

  /** List my staff notices. */
  @Get()
  @StaffAuth()
  list(@CurrentStaff() staff: StaffPrincipal) {
    return this.notifications.listStaff(staff.staffId);
  }

  /** Mark a notice as read. */
  @Post(':id/read')
  @StaffAuth()
  read(
    @Param('id', { schema: UuidParam }) id: string,
    @CurrentStaff() staff: StaffPrincipal,
  ) {
    return this.notifications.markStaffRead(staff.staffId, id);
  }
}
