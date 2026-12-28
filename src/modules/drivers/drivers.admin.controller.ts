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

  @Get()
  @StaffAuth('drivers.read')
  list(@Query({ schema: ListDriversQuery }) query: ListDriversQuery) {
    return this.drivers.list(query);
  }

  /** Dropdown choices of the driver form. */
  @Get('vehicle-options')
  @StaffAuth('drivers.read')
  vehicleOptions() {
    return this.vehicles.options();
  }

  /** Signed PUT URL. Send the returned id as `licenceId` with the driver. */
  @Post('licences')
  @StaffAuth('drivers.write')
  startLicence(
    @Body({ schema: StartLicenceBody }) body: StartLicenceBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.drivers.startLicence(body, writeMeta(staff, request));
  }

  @Get(':id')
  @StaffAuth('drivers.read')
  get(@Param('id', { schema: UuidParam }) id: string) {
    return this.drivers.get(id);
  }

  /** A link to the licence file that stops working after two minutes. */
  @Get(':id/licence')
  @StaffAuth('drivers.read')
  licence(@Param('id', { schema: UuidParam }) id: string) {
    return this.drivers.licence(id);
  }

  @Post()
  @StaffAuth('drivers.write')
  create(
    @Body({ schema: CreateDriverBody }) body: CreateDriverBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.drivers.create(body, writeMeta(staff, request));
  }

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
