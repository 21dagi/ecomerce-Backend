import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module.js';
import { SupportChatAdminController } from './support-chat.admin.controller.js';
import { SupportChatCookie } from './support-chat.cookie.js';
import { SupportChatCustomerController } from './support-chat.customer.controller.js';
import { SupportChatRepository } from './support-chat.repository.js';
import { SupportChatService } from './support-chat.service.js';

/** Customer support chat and the staff inbox. */
@Module({
  imports: [IdentityModule],
  controllers: [SupportChatCustomerController, SupportChatAdminController],
  providers: [SupportChatCookie, SupportChatRepository, SupportChatService],
  exports: [SupportChatRepository],
})
export class SupportChatModule {}
