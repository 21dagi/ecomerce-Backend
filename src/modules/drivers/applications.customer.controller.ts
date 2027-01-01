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

  /**
   * Read my application.
   *
   * The open one, or the last rejected one, or null.
   */
  @Get()
  @CustomerAuth()
  get(@CurrentCustomer() customer: CustomerPrincipal) {
    return this.applications.get(customer.customerId);
  }

  /**
   * Choices for the vehicle form.
   *
   * Vehicle types, brands, models and colours.
   */
  @Get('vehicle-options')
  @CustomerAuth()
  vehicleOptions() {
    return this.vehicles.options();
  }

  /**
   * Upload a driver licence.
   *
   * Answers a signed address. Send the file there with PUT, then send the
   * returned id as `licenceId` with the driver.
   */
  @Post('licences')
  @CustomerAuth()
  @Throttle({ default: { limit: 20, ttl: MINUTE } })
  startLicence(
    @Body({ schema: StartLicenceBody }) body: StartLicenceBody,
    @CurrentCustomer() customer: CustomerPrincipal,
  ) {
    return this.applications.startLicence(body, customer.customerId);
  }

  /**
   * Apply as a driver or company.
   *
   * `kind` is `self` or `company`. 409 while another application is open.
   */
  @Post()
  @CustomerAuth()
  @Throttle({ default: { limit: 10, ttl: MINUTE } })
  apply(
    @Body({ schema: ApplicationBody }) body: ApplicationBody,
    @CurrentCustomer() customer: CustomerPrincipal,
  ) {
    return this.applications.apply(body, customer.customerId);
  }

  /** Withdraw my application. */
  @Delete()
  @CustomerAuth()
  @HttpCode(HttpStatus.OK)
  withdraw(@CurrentCustomer() customer: CustomerPrincipal) {
    return this.applications.withdraw(customer.customerId);
  }
}
