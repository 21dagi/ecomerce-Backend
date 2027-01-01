import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  Req,
} from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import { Public } from '../identity/access/access.decorators.js';
import { PaymentsService } from './payments.service.js';

@Controller('webhooks')
export class ChapaWebhookController {
  constructor(private readonly payments: PaymentsService) {}

  /**
   * Chapa reports a payment.
   *
   * Called by Chapa, not by people. It must be signed with the webhook secret
   * in `x-chapa-signature` or `chapa-signature`, otherwise it is refused. The
   * payment is then checked with Chapa itself before an order becomes paid.
   */
  @Post('chapa')
  @Public()
  @HttpCode(HttpStatus.OK)
  handle(
    @Req() request: NodeRequest,
    @Body() payload: Record<string, unknown>,
    @Headers('chapa-signature') chapaSignature: string | undefined,
    @Headers('x-chapa-signature') altSignature: string | undefined,
  ) {
    const rawBody = request.rawBody;
    if (!rawBody) {
      throw new AppError(
        ErrorCode.BAD_REQUEST,
        HttpStatus.BAD_REQUEST,
        'Webhook body is missing.',
      );
    }
    return this.payments.handleWebhook({
      rawBody,
      signature: chapaSignature ?? altSignature,
      payload: payload ?? {},
    });
  }
}
