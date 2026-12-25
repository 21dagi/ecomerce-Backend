import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module.js';
import { SupportChatAdminController } from './support-chat.admin.controller.js';
import { SupportChatCookie } from './support-chat.cookie.js';
import { SupportChatPublicController } from './support-chat.public.controller.js';
import { SupportChatService } from './support-chat.service.js';

/** Shopper support chat and the staff inbox. */
@Module({
  imports: [IdentityModule],
  controllers: [SupportChatPublicController, SupportChatAdminController],
  providers: [SupportChatCookie, SupportChatService],
})
export class SupportChatModule {}
