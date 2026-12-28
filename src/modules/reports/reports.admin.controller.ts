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

  @Get('admin/dashboard')
  @StaffAuth('dashboard.read')
  dashboard(
    @Query({ schema: DashboardQuery }) query: DashboardQuery,
    @CurrentStaff() staff: StaffPrincipal,
  ) {
    return this.dashboards.get(query.range, staff.permissions);
  }

  /** The counters beside the admin menu. */
  @Get('admin/work')
  @StaffAuth()
  work(@CurrentStaff() staff: StaffPrincipal) {
    return this.dashboards.work(staff.permissions);
  }

  @Get('admin/activity')
  @StaffAuth('activity.read')
  activity(@Query('q') q?: string) {
    return this.reports.activity(q);
  }

  /** Categories and brands to filter by, and the reports this person may open. */
  @Get('admin/reports/options')
  @StaffAuth('reports.read')
  reportOptions(@CurrentStaff() staff: StaffPrincipal) {
    return this.center.options(staff.permissions);
  }

  @Get('admin/reports/overview')
  @StaffAuth('reports.read')
  reportOverview(
    @Query({ schema: ReportFilters }) query: ReportFilters,
    @CurrentStaff() staff: StaffPrincipal,
  ) {
    return this.center.overview(query, staff.permissions);
  }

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
