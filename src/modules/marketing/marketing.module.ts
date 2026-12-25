import { Module } from '@nestjs/common';
import { CartModule } from '../cart/cart.module.js';
import { AdsAdminController } from './ads.admin.controller.js';
import { AdsPublicController } from './ads.public.controller.js';
import { AdsRepository } from './ads.repository.js';
import { AdsService } from './ads.service.js';
import { CampaignsAdminController } from './campaigns.admin.controller.js';
import { CampaignsPublicController } from './campaigns.public.controller.js';
import { CampaignsService } from './campaigns.service.js';
import { DiscountsAdminController } from './discounts.admin.controller.js';
import { DiscountsAdminService } from './discounts.admin.service.js';
import { DiscountsPublicController } from './discounts.public.controller.js';
import { DiscountsRepository } from './discounts.repository.js';
import { DiscountsService } from './discounts.service.js';

/** Ads, discounts, campaigns and UTM visits. */
@Module({
  imports: [CartModule],
  controllers: [
    DiscountsPublicController,
    DiscountsAdminController,
    AdsPublicController,
    AdsAdminController,
    CampaignsPublicController,
    CampaignsAdminController,
  ],
  providers: [
    DiscountsRepository,
    DiscountsService,
    DiscountsAdminService,
    AdsRepository,
    AdsService,
    CampaignsService,
  ],
  exports: [DiscountsService, DiscountsRepository],
})
export class MarketingModule {}
