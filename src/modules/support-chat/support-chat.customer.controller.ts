import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
} from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { Throttle } from '@nestjs/throttler';
import { CustomerAuth } from '../identity/access/access.decorators.js';
import type { CustomerPrincipal } from '../identity/access/access.types.js';
import { CurrentCustomer } from '../identity/access/current-principal.decorators.js';
import {
  SupportChatMessageBody,
  SupportChatReadBody,
} from './dto/support-chat.body.js';
import { SupportChatCookie } from './support-chat.cookie.js';
import { SupportChatService } from './support-chat.service.js';

/** Customers sign in before they can write to support. */
@Controller('support/chat')
@CustomerAuth()
export class SupportChatCustomerController {
  constructor(
    private readonly chat: SupportChatService,
    private readonly guestCookie: SupportChatCookie,
  ) {}

  /** Read my chat with support. */
  @Get()
  get(
    @CurrentCustomer() customer: CustomerPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.chat.forCustomer(
      customer.customerId,
      this.guestCookie.readThreadId(request),
    );
  }

  /** Number of unread replies. */
  @Get('unread')
  unread(@CurrentCustomer() customer: CustomerPrincipal) {
    return this.chat.customerUnread(customer.customerId);
  }

  /**
   * Write to support.
   *
   * 403 `SUPPORT_CHAT_BLOCKED` when staff blocked you.
   */
  @Post('messages')
  @HttpCode(HttpStatus.CREATED)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  send(
    @Body({ schema: SupportChatMessageBody }) body: SupportChatMessageBody,
    @CurrentCustomer() customer: CustomerPrincipal,
  ) {
    return this.chat.sendAsCustomer(customer.customerId, body.body);
  }

  /**
   * Mark replies as read.
   *
   * Up to the message `messageId`.
   */
  @Post('read')
  @HttpCode(HttpStatus.NO_CONTENT)
  read(
    @Body({ schema: SupportChatReadBody }) body: SupportChatReadBody,
    @CurrentCustomer() customer: CustomerPrincipal,
  ) {
    return this.chat.readAsCustomer(customer.customerId, body.messageId);
  }
}
