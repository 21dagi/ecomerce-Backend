import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { getClientInfo } from '../../common/http/client-info.js';
import { StaffAuth } from '../identity/access/access.decorators.js';
import type { StaffPrincipal } from '../identity/access/access.types.js';
import { CurrentStaff } from '../identity/access/current-principal.decorators.js';
import { UuidParam } from '../cart/dto/uuid.param.js';
import { PatchWarrantyBody, UpsertWarrantyBody } from './dto/warranty.body.js';
import { WarrantyService } from './warranty.service.js';

@Controller('admin/warranty')
export class WarrantyAdminController {
  constructor(private readonly warranty: WarrantyService) {}

  /** List warranties. */
  @Get()
  @StaffAuth('warranty.manage')
  list() {
    return this.warranty.list();
  }

  /** Register a serial number. */
  @Post()
  @StaffAuth('warranty.manage')
  create(
    @Body({ schema: UpsertWarrantyBody }) body: UpsertWarrantyBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.warranty.create(body, {
      staffUserId: staff.staffId,
      ip: getClientInfo(request).ip,
    });
  }

  /**
   * Change a warranty.
   *
   * Only the fields you send are changed.
   */
  @Patch(':id')
  @StaffAuth('warranty.manage')
  patch(
    @Param('id', { schema: UuidParam }) id: string,
    @Body({ schema: PatchWarrantyBody }) body: PatchWarrantyBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.warranty.patch(id, body, {
      staffUserId: staff.staffId,
      ip: getClientInfo(request).ip,
    });
  }

  /** Delete a warranty. */
  @Delete(':id')
  @StaffAuth('warranty.manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @Param('id', { schema: UuidParam }) id: string,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    await this.warranty.remove(id, {
      staffUserId: staff.staffId,
      ip: getClientInfo(request).ip,
    });
  }
}
