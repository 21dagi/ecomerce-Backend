import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { Public } from '../identity/access/access.decorators.js';
import { RecordSearchBody, SearchHintsQuery } from './dto/search.body.js';
import { SearchService } from './search.service.js';

/** Storefront search hints, query logging, and ranked catalog lookup. */
@Controller()
export class SearchPublicController {
  constructor(private readonly search: SearchService) {}

  /** Search suggestions. */
  @Get('search/hints')
  @Public()
  searchHints(@Query({ schema: SearchHintsQuery }) query: SearchHintsQuery) {
    return this.search.hints(query);
  }

  /**
   * Record a search.
   *
   * For trending searches and the search report.
   */
  @Post('search')
  @Public()
  recordSearch(@Body({ schema: RecordSearchBody }) body: RecordSearchBody) {
    return this.search.record(body);
  }
}
