import { Module } from '@nestjs/common';
import { MediaModule } from '../media/media.module.js';
import { ApplicationsCustomerController } from './applications.customer.controller.js';
import { ApplicationsRepository } from './applications.repository.js';
import { ApplicationsService } from './applications.service.js';
import { CompaniesAdminController } from './companies.admin.controller.js';
import { CompaniesRepository } from './companies.repository.js';
import { CompaniesService } from './companies.service.js';
import { DriversAdminController } from './drivers.admin.controller.js';
import { DriversRepository } from './drivers.repository.js';
import { DriversService } from './drivers.service.js';
import { VehicleFormService } from './vehicle-form.service.js';

/** Drivers, delivery companies, and their "Work with us" applications. */
@Module({
  imports: [MediaModule],
  controllers: [
    DriversAdminController,
    CompaniesAdminController,
    ApplicationsCustomerController,
  ],
  providers: [
    DriversRepository,
    DriversService,
    CompaniesRepository,
    CompaniesService,
    VehicleFormService,
    ApplicationsRepository,
    ApplicationsService,
  ],
  exports: [DriversRepository],
})
export class DriversModule {}
