import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module.js';
import { StaffAdminController } from './staff.admin.controller.js';
import { StaffAdminService } from './staff.service.js';

/** Staff accounts and roles. Disable rather than delete. */
@Module({
  imports: [IdentityModule],
  controllers: [StaffAdminController],
  providers: [StaffAdminService],
})
export class StaffModule {}
