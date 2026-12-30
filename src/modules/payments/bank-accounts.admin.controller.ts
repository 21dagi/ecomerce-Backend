import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Req,
} from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { getClientInfo } from '../../common/http/client-info.js';
import { UuidParam } from '../cart/dto/uuid.param.js';
import { StaffAuth } from '../identity/access/access.decorators.js';
import type { StaffPrincipal } from '../identity/access/access.types.js';
import { CurrentStaff } from '../identity/access/current-principal.decorators.js';
import { BankAccountsService } from './bank-accounts.service.js';
import { BankAccountBody } from './dto/bank-account.body.js';

/** Finance can look. Only those who run the store settings can change them. */
@Controller('admin/bank-accounts')
export class BankAccountsAdminController {
  constructor(private readonly accounts: BankAccountsService) {}

  @Get()
  @StaffAuth('payments.read')
  list() {
    return this.accounts.list();
  }

  @Post()
  @StaffAuth('settings.write')
  create(
    @Body({ schema: BankAccountBody }) body: BankAccountBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.accounts.create(body, writeMeta(staff, request));
  }

  @Put(':id')
  @StaffAuth('settings.write')
  update(
    @Param('id', { schema: UuidParam }) id: string,
    @Body({ schema: BankAccountBody }) body: BankAccountBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.accounts.update(id, body, writeMeta(staff, request));
  }

  @Delete(':id')
  @StaffAuth('settings.write')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Param('id', { schema: UuidParam }) id: string,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.accounts.remove(id, writeMeta(staff, request));
  }
}

function writeMeta(staff: StaffPrincipal, request: NodeRequest) {
  return { staffUserId: staff.staffId, ip: getClientInfo(request).ip };
}
