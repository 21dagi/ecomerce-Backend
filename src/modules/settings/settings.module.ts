import { Module } from '@nestjs/common';
import { SettingsAdminController } from './settings.admin.controller.js';
import { SettingsPublicController } from './settings.public.controller.js';
import { SettingsService } from './settings.service.js';

/** Store settings and public support/chat fields. */
@Module({
  controllers: [SettingsPublicController, SettingsAdminController],
  providers: [SettingsService],
})
export class SettingsModule {}
