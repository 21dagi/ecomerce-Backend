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

  /**
   * Review a product.
   *
   * Stars, and a comment if you like. Only after a paid and delivered order
   * with this product, once per product.
   */
  @Post('products/:id/reviews')
  create(
    @Param('id', { schema: UuidParam }) id: string,
    @Body({ schema: CreateReviewBody }) body: CreateReviewBody,
    @CurrentCustomer() customer: CustomerPrincipal,
  ) {
    return this.reviews.create(id, body, customer.customerId);
  }

  /**
   * Can I review this product.
   *
   * And my review, if there is one.
   */
  @Get('me/products/:id/review')
  mine(
    @Param('id', { schema: UuidParam }) id: string,
    @CurrentCustomer() customer: CustomerPrincipal,
  ) {
    return this.reviews.mine(id, customer.customerId);
  }

  /**
   * The order to ask about now.
   *
   * A delivered order without reviews for the "rate your order" window, or
   * null.
   */
  @Get('me/review-prompt')
  prompt(@CurrentCustomer() customer: CustomerPrincipal) {
    return this.prompts.next(customer.customerId);
  }

  /**
   * Not now.
   *
   * Asks again after 1, 3 and 7 days, then never.
   */
  @Post('me/review-prompt/:orderNumber/close')
  @HttpCode(HttpStatus.NO_CONTENT)
  close(
    @Param('orderNumber', { schema: OrderNumberParam }) orderNumber: string,
    @CurrentCustomer() customer: CustomerPrincipal,
  ): Promise<void> {
    return this.prompts.close(customer.customerId, orderNumber);
  }
}
