import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module.js';
import { ReviewsAdminController } from './reviews.admin.controller.js';
import { ReviewPromptsRepository } from './review-prompts.repository.js';
import { ReviewPromptsService } from './review-prompts.service.js';
import { ReviewsCustomerController } from './reviews.customer.controller.js';
import { ReviewsPublicController } from './reviews.public.controller.js';
import { ReviewsService } from './reviews.service.js';

/** Public reviews and staff moderation. */
@Module({
  imports: [IdentityModule],
  controllers: [
    ReviewsPublicController,
    ReviewsCustomerController,
    ReviewsAdminController,
  ],
  providers: [ReviewsService, ReviewPromptsService, ReviewPromptsRepository],
})
export class ReviewsModule {}
