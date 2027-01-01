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
import { CompaniesService } from './companies.service.js';
import {
  ApproveCompanyBody,
  CreateCompanyBody,
  PatchCompanyBody,
} from './dto/company.body.js';
import { RejectBody } from './dto/driver.body.js';
import { ListCompaniesQuery } from './dto/list.query.js';

@Controller('admin/delivery-companies')
export class CompaniesAdminController {
  constructor(private readonly companies: CompaniesService) {}

  /**
   * List delivery companies.
   *
   * `status` is `approved` unless you ask for `pending` or `rejected`.
   */
  @Get()
  @StaffAuth('drivers.read')
  list(@Query({ schema: ListCompaniesQuery }) query: ListCompaniesQuery) {
    return this.companies.list(query);
  }

  /**
   * Read one company.
   *
   * With its drivers.
   */
  @Get(':id')
  @StaffAuth('drivers.read')
  get(@Param('id', { schema: UuidParam }) id: string) {
    return this.companies.get(id);
  }

  /**
   * Register a company.
   *
   * Drivers can be added in the same form. All are saved, or nothing is.
   */
  @Post()
  @StaffAuth('drivers.write')
  create(
    @Body({ schema: CreateCompanyBody }) body: CreateCompanyBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.companies.create(body, writeMeta(staff, request));
  }

  /**
   * Change a company.
   *
   * Only the fields you send are changed.
   */
  @Patch(':id')
  @StaffAuth('drivers.write')
  patch(
    @Param('id', { schema: UuidParam }) id: string,
    @Body({ schema: PatchCompanyBody }) body: PatchCompanyBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.companies.patch(id, body, writeMeta(staff, request));
  }

  /**
   * Approve a company.
   *
   * With `approveDrivers: false` its drivers are approved one by one.
   */
  @Post(':id/approve')
  @StaffAuth('drivers.approve')
  @HttpCode(HttpStatus.OK)
  approve(
    @Param('id', { schema: UuidParam }) id: string,
    @Body({ schema: ApproveCompanyBody }) body: ApproveCompanyBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.companies.approve(id, body, writeMeta(staff, request));
  }

  /**
   * Reject a company.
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
    return this.companies.reject(id, body.reason, writeMeta(staff, request));
  }
}

function writeMeta(staff: StaffPrincipal, request: NodeRequest) {
  return { staffUserId: staff.staffId, ip: getClientInfo(request).ip };
}
