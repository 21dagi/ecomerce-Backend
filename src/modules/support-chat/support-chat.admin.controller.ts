import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { getClientInfo } from '../../common/http/client-info.js';
import { UuidParam } from '../cart/dto/uuid.param.js';
import { StaffAuth } from '../identity/access/access.decorators.js';
import type { StaffPrincipal } from '../identity/access/access.types.js';
import { CurrentStaff } from '../identity/access/current-principal.decorators.js';
import {
  SupportChatListQuery,
  SupportChatMessageBody,
  SupportChatReadBody,
} from './dto/support-chat.body.js';
import { SupportChatService } from './support-chat.service.js';

@Controller('admin/support/chat')
@StaffAuth('support.manage')
export class SupportChatAdminController {
  constructor(private readonly chat: SupportChatService) {}

  /**
   * List chats.
   *
   * `view` is `inbox` or `blocked`.
   */
  @Get()
  list(@Query({ schema: SupportChatListQuery }) query: SupportChatListQuery) {
    return this.chat.list(query);
  }

  /** Number of unread messages. */
  @Get('unread')
  unread() {
    return this.chat.staffUnread();
  }

  /** Read one chat. */
  @Get(':id')
  get(
    @Param('id', { schema: UuidParam }) id: string,
    @CurrentStaff() staff: StaffPrincipal,
  ) {
    return this.chat.forStaff(id, staff.permissions.has('orders.read'));
  }

  /** Reply to a customer. */
  @Post(':id/messages')
  @HttpCode(HttpStatus.CREATED)
  reply(
    @Param('id', { schema: UuidParam }) id: string,
    @Body({ schema: SupportChatMessageBody }) body: SupportChatMessageBody,
    @CurrentStaff() staff: StaffPrincipal,
  ) {
    return this.chat.reply(id, body.body, staff.staffId);
  }

  /**
   * Mark a chat as read.
   *
   * Up to the message `messageId`.
   */
  @Post(':id/read')
  @HttpCode(HttpStatus.NO_CONTENT)
  read(
    @Param('id', { schema: UuidParam }) id: string,
    @Body({ schema: SupportChatReadBody }) body: SupportChatReadBody,
  ) {
    return this.chat.readAsStaff(id, body.messageId);
  }

  /**
   * Block a customer from support.
   *
   * They can still shop.
   */
  @Post(':id/block')
  @HttpCode(HttpStatus.NO_CONTENT)
  block(
    @Param('id', { schema: UuidParam }) id: string,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.chat.setBlocked(
      id,
      true,
      staff.staffId,
      getClientInfo(request).ip,
    );
  }

  /** Unblock a customer. */
  @Post(':id/unblock')
  @HttpCode(HttpStatus.NO_CONTENT)
  unblock(
    @Param('id', { schema: UuidParam }) id: string,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.chat.setBlocked(
      id,
      false,
      staff.staffId,
      getClientInfo(request).ip,
    );
  }
}
