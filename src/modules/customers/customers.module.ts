import { Module } from '@nestjs/common';
import { CustomersAdminController } from './customers.admin.controller.js';
import { CustomersService } from './customers.service.js';

/** Customer list, notes, tags and block. */
@Module({
  controllers: [CustomersAdminController],
  providers: [CustomersService],
})
export class CustomersModule {}
