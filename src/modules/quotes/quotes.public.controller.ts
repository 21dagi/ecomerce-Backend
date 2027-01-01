import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
} from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { Public } from '../identity/access/access.decorators.js';
import { SessionCookie } from '../identity/session/session-cookie.js';
import { SessionService } from '../identity/session/session.service.js';
import { CreateQuoteBody } from './dto/quote.body.js';
import { QuotesService } from './quotes.service.js';

@Controller('quotes')
export class QuotesPublicController {
  constructor(
    private readonly quotes: QuotesService,
    private readonly sessions: SessionService,
    private readonly cookies: SessionCookie,
  ) {}

  /**
   * Ask for a quote.
   *
   * For companies and large orders. Works without an account.
   */
  @Post()
  @Public()
  @HttpCode(HttpStatus.CREATED)
  async create(
    @Body({ schema: CreateQuoteBody }) body: CreateQuoteBody,
    @Req() request: NodeRequest,
  ) {
    const session = await this.sessions.load(
      'customer',
      this.cookies.read(request, 'customer'),
    );
    return this.quotes.create(body, session?.record.userId ?? null);
  }
}
