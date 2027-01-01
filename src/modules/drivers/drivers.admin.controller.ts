import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { getClientInfo } from '../../common/http/client-info.js';
import { UuidParam } from '../cart/dto/uuid.param.js';
import { StaffAuth } from '../identity/access/access.decorators.js';
import type { StaffPrincipal } from '../identity/access/access.types.js';
import { CurrentStaff } from '../identity/access/current-principal.decorators.js';
import {
  CreateDriverBody,
  PatchDriverBody,
  RejectBody,
  StartLicenceBody,
} from './dto/driver.body.js';
import { ListDriversQuery } from './dto/list.query.js';
import { DriversService } from './drivers.service.js';
import { VehicleFormService } from './vehicle-form.service.js';

@Controller('admin/drivers')
export class DriversAdminController {
  constructor(
    private readonly drivers: DriversService,
    private readonly vehicles: VehicleFormService,
  ) {}

  /**
   * List drivers.
   *
   * `status` is `approved` unless you ask for `pending` or `rejected`.
   */
  @Get()
  @StaffAuth('drivers.read')
  list(@Query({ schema: ListDriversQuery }) query: ListDriversQuery) {
    return this.drivers.list(query);
  }

  /**
   * Choices for the vehicle form.
   *
   * Vehicle types, brands, models and colours. Use a type's `id` as `typeId`.
   */
  @Get('vehicle-options')
  @StaffAuth('drivers.read')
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
  @StaffAuth('drivers.write')
  startLicence(
    @Body({ schema: StartLicenceBody }) body: StartLicenceBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.drivers.startLicence(body, writeMeta(staff, request));
  }

  /**
   * Read one driver.
   *
   * With vehicle, live orders and delivery history.
   */
  @Get(':id')
  @StaffAuth('drivers.read')
  get(@Param('id', { schema: UuidParam }) id: string) {
    return this.drivers.get(id);
  }

  /**
   * See a driver licence.
   *
   * A link that works for two minutes.
   */
  @Get(':id/licence')
  @StaffAuth('drivers.read')
  licence(@Param('id', { schema: UuidParam }) id: string) {
    return this.drivers.licence(id);
  }

  /**
   * Register a driver.
   *
   * Staff registrations are approved at once. Without `companyId` the driver
   * works for themselves.
   */
  @Post()
  @StaffAuth('drivers.write')
  create(
    @Body({ schema: CreateDriverBody }) body: CreateDriverBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.drivers.create(body, writeMeta(staff, request));
  }

  /**
   * Change a driver.
   *
   * Only the fields you send are changed. `vehicle` is replaced as a whole.
   */
  @Patch(':id')
  @StaffAuth('drivers.write')
  patch(
    @Param('id', { schema: UuidParam }) id: string,
    @Body({ schema: PatchDriverBody }) body: PatchDriverBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.drivers.patch(id, body, writeMeta(staff, request));
  }

  /** Approve a driver. */
  @Post(':id/approve')
  @StaffAuth('drivers.approve')
  @HttpCode(HttpStatus.OK)
  approve(
    @Param('id', { schema: UuidParam }) id: string,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.drivers.approve(id, writeMeta(staff, request));
  }

  /**
   * Reject a driver.
   *
   * The applicant sees the reason.
   */
  @Post(':id/reject')
  @StaffAuth('drivers.approve')
  @HttpCode(HttpStatus.OK)
  reject(
    @Param('id', { schema: UuidParam }) id: string,
    @Body({ schema: RejectBody }) body: RejectBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.drivers.reject(id, body.reason, writeMeta(staff, request));
  }
}

function writeMeta(staff: StaffPrincipal, request: NodeRequest) {
  return { staffUserId: staff.staffId, ip: getClientInfo(request).ip };
}
