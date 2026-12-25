import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module.js';
import { ReviewsAdminController } from './reviews.admin.controller.js';
import { ReviewsPublicController } from './reviews.public.controller.js';
import { ReviewsService } from './reviews.service.js';

/** Public reviews and staff moderation. */
@Module({
  imports: [IdentityModule],
  controllers: [ReviewsPublicController, ReviewsAdminController],
  providers: [ReviewsService],
})
export class ReviewsModule {}
