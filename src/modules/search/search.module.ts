import { Module } from '@nestjs/common';
import { SearchAdminController } from './search.admin.controller.js';
import { SearchCache } from './search.cache.js';
import { SearchPublicController } from './search.public.controller.js';
import { SearchRepository } from './search.repository.js';
import { SearchService } from './search.service.js';
import { StaffSearchRepository } from './staff-search.repository.js';
import { StaffSearchService } from './staff-search.service.js';

/** Ranked catalog search, hints, and query logging. */
@Module({
  controllers: [SearchPublicController, SearchAdminController],
  providers: [
    SearchCache,
    SearchRepository,
    SearchService,
    StaffSearchRepository,
    StaffSearchService,
  ],
  exports: [SearchService],
})
export class SearchModule {}
