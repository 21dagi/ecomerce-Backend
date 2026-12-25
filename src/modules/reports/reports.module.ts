import { Module } from '@nestjs/common';
import { OrdersModule } from '../orders/orders.module.js';
import { ReportsAdminController } from './reports.admin.controller.js';
import { ReportsService } from './reports.service.js';

/** Dashboard, activity, sales reports and CSV export. */
@Module({
  imports: [OrdersModule],
  controllers: [ReportsAdminController],
  providers: [ReportsService],
})
export class ReportsModule {}
