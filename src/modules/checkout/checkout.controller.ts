import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { NodeRequest, NodeResponse } from '@nestjs/platform-node';
import { CustomerAuth } from '../identity/access/access.decorators.js';
import { CheckoutService } from './checkout.service.js';
import { CheckoutBody } from './dto/checkout.body.js';

@Controller('checkout')
@CustomerAuth()
export class CheckoutController {
  constructor(private readonly checkout: CheckoutService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  place(
    @Body({ schema: CheckoutBody }) body: CheckoutBody,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Req() request: NodeRequest,
    @Res({ passthrough: true }) response: NodeResponse,
  ) {
    return this.checkout.place(request, response, body, idempotencyKey);
  }
}
