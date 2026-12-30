import { Module } from '@nestjs/common';
import { ProductViewsPublicController } from './product-views.public.controller.js';
import { ProductViewsRepository } from './product-views.repository.js';
import { ProductViewsService } from './product-views.service.js';
import { VisitorCookie } from './visitor.cookie.js';

/** How many people looked at a product. */
@Module({
  controllers: [ProductViewsPublicController],
  providers: [ProductViewsService, ProductViewsRepository, VisitorCookie],
  exports: [ProductViewsService],
})
export class ProductViewsModule {}
