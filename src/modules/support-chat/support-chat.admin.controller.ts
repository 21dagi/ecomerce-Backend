import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { StaffAuth } from '../identity/access/access.decorators.js';
import type { StaffPrincipal } from '../identity/access/access.types.js';
import { CurrentStaff } from '../identity/access/current-principal.decorators.js';
import { UuidParam } from '../cart/dto/uuid.param.js';
import { SupportChatMessageBody } from './dto/support-chat.body.js';
import { SupportChatService } from './support-chat.service.js';

@Controller('admin/support/chat')
export class SupportChatAdminController {
  constructor(private readonly chat: SupportChatService) {}

  @Get()
  @StaffAuth('support.manage')
  list() {
    return this.chat.listThreads();
  }

  @Get(':id')
  @StaffAuth('support.manage')
  get(@Param('id', { schema: UuidParam }) id: string) {
    return this.chat.getAdminThread(id);
  }

  @Post(':id/messages')
  @StaffAuth('support.manage')
  @HttpCode(HttpStatus.CREATED)
  reply(
    @Param('id', { schema: UuidParam }) id: string,
    @Body({ schema: SupportChatMessageBody }) body: SupportChatMessageBody,
    @CurrentStaff() staff: StaffPrincipal,
  ) {
    return this.chat.sendStaffMessage(id, body, staff.staffId);
  }
}
