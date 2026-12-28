import { Module } from '@nestjs/common';
import { OrdersModule } from '../orders/orders.module.js';
import { SupportChatModule } from '../support-chat/support-chat.module.js';
import { DashboardRepository } from './dashboard.repository.js';
import { DashboardService } from './dashboard.service.js';
import { ReportCenterRepository } from './report-center.repository.js';
import { ReportCenterService } from './report-center.service.js';
import { ReportsAdminController } from './reports.admin.controller.js';
import { ReportsService } from './reports.service.js';

/** Dashboard, activity, reports and their Excel export. */
@Module({
  imports: [OrdersModule, SupportChatModule],
  controllers: [ReportsAdminController],
  providers: [
    DashboardRepository,
    DashboardService,
    ReportCenterRepository,
    ReportCenterService,
    ReportsService,
  ],
})
export class ReportsModule {}
