import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import { UuidParam } from '../cart/dto/uuid.param.js';
import { CustomerAuth } from '../identity/access/access.decorators.js';
import type { CustomerPrincipal } from '../identity/access/access.types.js';
import { CurrentCustomer } from '../identity/access/current-principal.decorators.js';
import { OrderNumberParam } from '../orders/dto/order-number.param.js';
import { CreateReviewBody } from './dto/create-review.body.js';
import { ReviewPromptsService } from './review-prompts.service.js';
import { ReviewsService } from './reviews.service.js';

@Controller()
@CustomerAuth()
export class ReviewsCustomerController {
  constructor(
    private readonly reviews: ReviewsService,
    private readonly prompts: ReviewPromptsService,
  ) {}

  @Post('products/:id/reviews')
  create(
    @Param('id', { schema: UuidParam }) id: string,
    @Body({ schema: CreateReviewBody }) body: CreateReviewBody,
    @CurrentCustomer() customer: CustomerPrincipal,
  ) {
    return this.reviews.create(id, body, customer.customerId);
  }

  @Get('me/products/:id/review')
  mine(
    @Param('id', { schema: UuidParam }) id: string,
    @CurrentCustomer() customer: CustomerPrincipal,
  ) {
    return this.reviews.mine(id, customer.customerId);
  }

  /** The delivered order to ask about now, or null. */
  @Get('me/review-prompt')
  prompt(@CurrentCustomer() customer: CustomerPrincipal) {
    return this.prompts.next(customer.customerId);
  }

  @Post('me/review-prompt/:orderNumber/close')
  @HttpCode(HttpStatus.NO_CONTENT)
  close(
    @Param('orderNumber', { schema: OrderNumberParam }) orderNumber: string,
    @CurrentCustomer() customer: CustomerPrincipal,
  ): Promise<void> {
    return this.prompts.close(customer.customerId, orderNumber);
  }
}
