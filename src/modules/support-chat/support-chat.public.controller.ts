import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req, Res } from '@nestjs/common';
import type { NodeRequest, NodeResponse } from '@nestjs/platform-node';
import { Public } from '../identity/access/access.decorators.js';
import { SupportChatMessageBody } from './dto/support-chat.body.js';
import { SupportChatService } from './support-chat.service.js';

@Controller('support/chat')
export class SupportChatPublicController {
  constructor(private readonly chat: SupportChatService) {}

  @Get()
  @Public()
  get(
    @Req() request: NodeRequest,
    @Res({ passthrough: true }) response: NodeResponse,
  ) {
    return this.chat.getThread(request, response);
  }

  @Post('messages')
  @Public()
  @HttpCode(HttpStatus.CREATED)
  send(
    @Body({ schema: SupportChatMessageBody }) body: SupportChatMessageBody,
    @Req() request: NodeRequest,
    @Res({ passthrough: true }) response: NodeResponse,
  ) {
    return this.chat.sendCustomerMessage(request, response, body);
  }
}
