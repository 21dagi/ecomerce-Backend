import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module.js';
import { MediaModule } from '../media/media.module.js';
import { FeedbackAdminController } from './feedback.admin.controller.js';
import { FeedbackCustomerController } from './feedback.customer.controller.js';
import { FeedbackPublicController } from './feedback.public.controller.js';
import { FeedbackRepository } from './feedback.repository.js';
import { FeedbackService } from './feedback.service.js';

/** What customers think of the store, and the staff page that answers it. */
@Module({
  imports: [IdentityModule, MediaModule],
  controllers: [
    FeedbackPublicController,
    FeedbackCustomerController,
    FeedbackAdminController,
  ],
  providers: [FeedbackService, FeedbackRepository],
})
export class FeedbackModule {}
