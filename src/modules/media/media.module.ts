import { Module } from '@nestjs/common';
import { MediaAdminController } from './media.admin.controller.js';
import { MediaListeners } from './media.listeners.js';
import { MediaRepository } from './media.repository.js';
import { MediaService } from './media.service.js';

/** Signed MinIO uploads. Postgres keeps the key and public URL. */
@Module({
  controllers: [MediaAdminController],
  providers: [MediaService, MediaRepository, MediaListeners],
  exports: [MediaService],
})
export class MediaModule {}
