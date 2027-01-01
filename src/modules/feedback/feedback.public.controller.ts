import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
} from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../identity/access/access.decorators.js';
import { SessionCookie } from '../identity/session/session-cookie.js';
import { SessionService } from '../identity/session/session.service.js';
import { CreateFeedbackBody } from './dto/feedback.body.js';
import { FeedbackService } from './feedback.service.js';

const MINUTE = 60_000;

/** "Give us feedback" in the storefront footer. Works without an account. */
@Controller('feedback')
export class FeedbackPublicController {
  constructor(
    private readonly feedback: FeedbackService,
    private readonly sessions: SessionService,
    private readonly cookies: SessionCookie,
  ) {}

  /**
   * Send feedback.
   *
   * Works without an account. Leave `website` out: people cannot see that
   * field, so only bots fill it in.
   */
  @Post()
  @Public()
  @HttpCode(HttpStatus.CREATED)
  @Throttle({ default: { limit: 10, ttl: 10 * MINUTE } })
  async create(
    @Body({ schema: CreateFeedbackBody }) body: CreateFeedbackBody,
    @Req() request: NodeRequest,
  ) {
    const session = await this.sessions.load(
      'customer',
      this.cookies.read(request, 'customer'),
    );
    return this.feedback.create(body, session?.record.userId ?? null);
  }
}
