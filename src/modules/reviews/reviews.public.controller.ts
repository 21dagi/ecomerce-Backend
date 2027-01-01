import { Controller, Get, Param } from '@nestjs/common';
import { ProductSlugParam } from '../catalog/dto/product-slug.param.js';
import { Public } from '../identity/access/access.decorators.js';
import { ReviewsService } from './reviews.service.js';

@Controller()
export class ReviewsPublicController {
  constructor(private readonly reviews: ReviewsService) {}

  /**
   * Read reviews of a product.
   *
   * Only published ones.
   */
  @Get('products/:slug/reviews')
  @Public()
  list(@Param('slug', { schema: ProductSlugParam }) slug: string) {
    return this.reviews.listPublic(slug);
  }
}
