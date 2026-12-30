import { Body, Controller, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CustomerAuth } from '../identity/access/access.decorators.js';
import type { CustomerPrincipal } from '../identity/access/access.types.js';
import { CurrentCustomer } from '../identity/access/current-principal.decorators.js';
import { StartPhotoBody } from './dto/feedback.body.js';
import { FeedbackService } from './feedback.service.js';

const MINUTE = 60_000;

@Controller('me/feedback')
export class FeedbackCustomerController {
  constructor(private readonly feedback: FeedbackService) {}

  /** Signed PUT URL. Send the returned id as `photoId` with the feedback. */
  @Post('photos')
  @CustomerAuth()
  @Throttle({ default: { limit: 10, ttl: 10 * MINUTE } })
  startPhoto(
    @Body({ schema: StartPhotoBody }) body: StartPhotoBody,
    @CurrentCustomer() customer: CustomerPrincipal,
  ) {
    return this.feedback.startPhoto(body, customer.customerId);
  }
}
