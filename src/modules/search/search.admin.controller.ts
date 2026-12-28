import { Controller, Get, Query } from '@nestjs/common';
import { StaffAuth } from '../identity/access/access.decorators.js';
import type { StaffPrincipal } from '../identity/access/access.types.js';
import { CurrentStaff } from '../identity/access/current-principal.decorators.js';
import { StaffSearchQuery } from './dto/staff-search.query.js';
import { StaffSearchService } from './staff-search.service.js';

@Controller('admin/search')
export class SearchAdminController {
  constructor(private readonly search: StaffSearchService) {}

  /** Any staff member may search. Each list needs its own permission. */
  @Get()
  @StaffAuth()
  find(
    @Query({ schema: StaffSearchQuery }) query: StaffSearchQuery,
    @CurrentStaff() staff: StaffPrincipal,
  ) {
    return this.search.find(query.q, staff.permissions);
  }
}
