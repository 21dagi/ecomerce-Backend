import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module.js';
import { QuotesAdminController } from './quotes.admin.controller.js';
import { QuotesPublicController } from './quotes.public.controller.js';
import { QuotesService } from './quotes.service.js';

/** Public quote requests and the staff queue. */
@Module({
  imports: [IdentityModule],
  controllers: [QuotesPublicController, QuotesAdminController],
  providers: [QuotesService],
})
export class QuotesModule {}
