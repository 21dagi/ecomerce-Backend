import { Controller, Get, Query } from '@nestjs/common';
import { StaffAuth } from '../identity/access/access.decorators.js';
import { ReportsService } from './reports.service.js';

@Controller()
export class ReportsAdminController {
  constructor(private readonly reports: ReportsService) {}

  @Get('admin/dashboard')
  @StaffAuth('dashboard.read')
  dashboard() {
    return this.reports.dashboard();
  }

  @Get('admin/activity')
  @StaffAuth('activity.read')
  activity(@Query('q') q?: string) {
    return this.reports.activity(q);
  }

  @Get('admin/reports/sales')
  @StaffAuth('reports.read')
  sales(@Query('from') from?: string, @Query('to') to?: string) {
    return this.reports.sales(from, to);
  }
}
