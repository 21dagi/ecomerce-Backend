import {
  Controller,
  Get,
  Param,
  Query,
  Req,
  StreamableFile,
} from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { getClientInfo } from '../../common/http/client-info.js';
import { StaffAuth } from '../identity/access/access.decorators.js';
import type { StaffPrincipal } from '../identity/access/access.types.js';
import { CurrentStaff } from '../identity/access/current-principal.decorators.js';
import { DashboardService } from './dashboard.service.js';
import { DashboardQuery } from './dto/dashboard.query.js';
import {
  ReportExportQuery,
  ReportFilters,
  ReportNameParam,
  ReportTableQuery,
} from './dto/report.query.js';
import { ReportCenterService } from './report-center.service.js';
import { ReportsService } from './reports.service.js';

@Controller()
export class ReportsAdminController {
  constructor(
    private readonly reports: ReportsService,
    private readonly dashboards: DashboardService,
    private readonly center: ReportCenterService,
  ) {}

  /**
   * Dashboard.
   *
   * Waiting work, sales, charts, stock that is running out and the latest
   * orders. Parts the staff member may not see are null.
   */
  @Get('admin/dashboard')
  @StaffAuth('dashboard.read')
  dashboard(
    @Query({ schema: DashboardQuery }) query: DashboardQuery,
    @CurrentStaff() staff: StaffPrincipal,
  ) {
    return this.dashboards.get(query.range, staff.permissions);
  }

  /** Counters beside the admin menu. */
  @Get('admin/work')
  @StaffAuth()
  work(@CurrentStaff() staff: StaffPrincipal) {
    return this.dashboards.work(staff.permissions);
  }

  /**
   * Activity log.
   *
   * What happened to orders, newest first. `q` searches order number, name and
   * phone.
   */
  @Get('admin/activity')
  @StaffAuth('activity.read')
  activity(@Query('q') q?: string) {
    return this.reports.activity(q);
  }

  /** Filters and reports I may open. */
  @Get('admin/reports/options')
  @StaffAuth('reports.read')
  reportOptions(@CurrentStaff() staff: StaffPrincipal) {
    return this.center.options(staff.permissions);
  }

  /**
   * Report overview.
   *
   * Key figures, trend, order outcomes, best sellers and products that do not
   * sell.
   */
  @Get('admin/reports/overview')
  @StaffAuth('reports.read')
  reportOverview(
    @Query({ schema: ReportFilters }) query: ReportFilters,
    @CurrentStaff() staff: StaffPrincipal,
  ) {
    return this.center.overview(query, staff.permissions);
  }

  /**
   * Download reports as Excel.
   *
   * One report or all of them, with the same filters.
   */
  @Get('admin/reports/export')
  @StaffAuth('reports.read', 'reports.export')
  async reportExport(
    @Query({ schema: ReportExportQuery }) query: ReportExportQuery,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    const { file, name } = await this.center.export(
      query,
      staff,
      getClientInfo(request).ip,
    );
    return new StreamableFile(file, {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: `attachment; filename="${name}"`,
      length: file.length,
    });
  }

  /**
   * Read one report.
   *
   * As a table with search, sorting, pages and totals. The names are in `GET
   * /admin/reports/options`.
   */
  @Get('admin/reports/:report')
  @StaffAuth('reports.read')
  report(
    @Param('report', { schema: ReportNameParam }) report: ReportNameParam,
    @Query({ schema: ReportTableQuery }) query: ReportTableQuery,
    @CurrentStaff() staff: StaffPrincipal,
  ) {
    return this.center.table(report, query, staff.permissions);
  }
}
