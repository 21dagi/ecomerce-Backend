import { Body, Controller, Get, Param, Post, Req } from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { ProductSlugParam } from '../catalog/dto/product-slug.param.js';
import { Public } from '../identity/access/access.decorators.js';
import { SessionCookie } from '../identity/session/session-cookie.js';
import { SessionService } from '../identity/session/session.service.js';
import { UuidParam } from '../cart/dto/uuid.param.js';
import { CreateReviewBody } from './dto/create-review.body.js';
import { ReviewsService } from './reviews.service.js';

@Controller()
export class ReviewsPublicController {
  constructor(
    private readonly reviews: ReviewsService,
    private readonly sessions: SessionService,
    private readonly cookies: SessionCookie,
  ) {}

  @Get('products/:slug/reviews')
  @Public()
  list(@Param('slug', { schema: ProductSlugParam }) slug: string) {
    return this.reviews.listPublic(slug);
  }

  @Post('products/:id/reviews')
  @Public()
  async create(
    @Param('id', { schema: UuidParam }) id: string,
    @Body({ schema: CreateReviewBody }) body: CreateReviewBody,
    @Req() request: NodeRequest,
  ) {
    const session = await this.sessions.load(
      'customer',
      this.cookies.read(request, 'customer'),
    );
    return this.reviews.create(id, body, session?.record.userId ?? null);
  }
}
