import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../identity/access/access.decorators.js';
import { ReasonBody } from '../orders/dto/reason.body.js';
import { DriverLinkService } from './driver-link.service.js';
import { DeclineBody, LinkCodeParam } from './dto/delivery-request.body.js';

const MINUTE = 60_000;

/** The page behind the SMS link. The code in the URL is the only key. */
@Controller('driver-requests/:code')
@Throttle({ default: { limit: 60, ttl: MINUTE } })
export class DriverLinkPublicController {
  constructor(private readonly links: DriverLinkService) {}

  /**
   * What the driver sees.
   *
   * Customer details appear only after accepting, and go away when the order
   * is finished.
   */
  @Get()
  @Public()
  @Header('Cache-Control', 'no-store')
  view(@Param('code', { schema: LinkCodeParam }) code: string) {
    return this.links.view(code);
  }

  /**
   * Accept the delivery.
   *
   * 409 `DELIVERY_REQUEST_CLOSED` when it is too late.
   */
  @Post('accept')
  @Public()
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 20, ttl: MINUTE } })
  accept(@Param('code', { schema: LinkCodeParam }) code: string) {
    return this.links.accept(code);
  }

  /** Decline the delivery. */
  @Post('decline')
  @Public()
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 20, ttl: MINUTE } })
  decline(
    @Param('code', { schema: LinkCodeParam }) code: string,
    @Body({ schema: DeclineBody }) body: DeclineBody,
  ) {
    return this.links.decline(code, body.reason ?? null);
  }

  /**
   * "I can't make it", after accepting.
   *
   * Works until the first package is handed over.
   */
  @Post('withdraw')
  @Public()
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 20, ttl: MINUTE } })
  withdraw(
    @Param('code', { schema: LinkCodeParam }) code: string,
    @Body({ schema: ReasonBody }) body: ReasonBody,
  ) {
    return this.links.withdraw(code, body.reason);
  }
}
