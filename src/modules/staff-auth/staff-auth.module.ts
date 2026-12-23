import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module.js';
import { StaffAuthController } from './staff-auth.controller.js';
import { StaffAuthService } from './staff-auth.service.js';
import { StaffRepository } from './staff.repository.js';

/** Staff authentication for the admin: login, logout, me, permissions. */
@Module({
  imports: [IdentityModule],
  controllers: [StaffAuthController],
  providers: [StaffAuthService, StaffRepository],
})
export class StaffAuthModule {}
