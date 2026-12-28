import { Module } from '@nestjs/common';
import { StockHoldsModule } from '../stock-holds/stock-holds.module.js';
import { CustomersAdminController } from './customers.admin.controller.js';
import { CustomersService } from './customers.service.js';

/** Customer list, notes, tags and block. */
@Module({
  imports: [StockHoldsModule],
  controllers: [CustomersAdminController],
  providers: [CustomersService],
})
export class CustomersModule {}
