import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CustomerAuth } from '../identity/access/access.decorators.js';
import type { CustomerPrincipal } from '../identity/access/access.types.js';
import { CurrentCustomer } from '../identity/access/current-principal.decorators.js';
import { ApplicationsService } from './applications.service.js';
import { ApplicationBody } from './dto/application.body.js';
import { StartLicenceBody } from './dto/driver.body.js';
import { VehicleFormService } from './vehicle-form.service.js';

const MINUTE = 60_000;

/** "Work with us": apply as a driver or a delivery company. */
@Controller('me/driver-application')
export class ApplicationsCustomerController {
  constructor(
    private readonly applications: ApplicationsService,
    private readonly vehicles: VehicleFormService,
  ) {}

  @Get()
  @CustomerAuth()
  get(@CurrentCustomer() customer: CustomerPrincipal) {
    return this.applications.get(customer.customerId);
  }

  @Get('vehicle-options')
  @CustomerAuth()
  vehicleOptions() {
    return this.vehicles.options();
  }

  /** Signed PUT URL. Send the returned id as `licenceId` with the driver. */
  @Post('licences')
  @CustomerAuth()
  @Throttle({ default: { limit: 20, ttl: MINUTE } })
  startLicence(
    @Body({ schema: StartLicenceBody }) body: StartLicenceBody,
    @CurrentCustomer() customer: CustomerPrincipal,
  ) {
    return this.applications.startLicence(body, customer.customerId);
  }

  @Post()
  @CustomerAuth()
  @Throttle({ default: { limit: 10, ttl: MINUTE } })
  apply(
    @Body({ schema: ApplicationBody }) body: ApplicationBody,
    @CurrentCustomer() customer: CustomerPrincipal,
  ) {
    return this.applications.apply(body, customer.customerId);
  }

  @Delete()
  @CustomerAuth()
  @HttpCode(HttpStatus.OK)
  withdraw(@CurrentCustomer() customer: CustomerPrincipal) {
    return this.applications.withdraw(customer.customerId);
  }
}
