import { Module } from '@nestjs/common';
import { SearchCache } from './search.cache.js';
import { SearchPublicController } from './search.public.controller.js';
import { SearchRepository } from './search.repository.js';
import { SearchService } from './search.service.js';

/** Ranked catalog search, hints, and query logging. */
@Module({
  controllers: [SearchPublicController],
  providers: [SearchCache, SearchRepository, SearchService],
  exports: [SearchService],
})
export class SearchModule {}
