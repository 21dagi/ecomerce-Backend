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
import { BrandsService } from './brands.service.js';
import { DeleteTermBody } from './dto/delete-term.body.js';
import { UuidParam } from './dto/uuid.param.js';
import { CreateBrandBody, PatchBrandBody } from './dto/upsert-brand.body.js';

@Controller('admin/brands')
export class BrandsAdminController {
  constructor(private readonly brands: BrandsService) {}

  /**
   * List brands.
   *
   * With their number of products, hidden ones too.
   */
  @Get()
  @StaffAuth('products.read')
  list() {
    return this.brands.listAdmin();
  }

  /**
   * Create a brand.
   *
   * For a logo, upload it under Images first and send its id as `logoMediaId`.
   */
  @Post()
  @StaffAuth('brands.write')
  create(
    @Body({ schema: CreateBrandBody }) body: CreateBrandBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.brands.create(body, metaOf(staff, request));
  }

  /**
   * Change a brand.
   *
   * Only the fields you send are changed.
   */
  @Patch(':id')
  @StaffAuth('brands.write')
  patch(
    @Param('id', { schema: UuidParam }) id: UuidParam,
    @Body({ schema: PatchBrandBody }) body: PatchBrandBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.brands.patch(id, body, metaOf(staff, request));
  }

  /**
   * Delete a brand.
   *
   * Its products move to the brand in `replacementId`, or have no brand.
   */
  @Delete(':id')
  @StaffAuth('brands.write')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @Param('id', { schema: UuidParam }) id: UuidParam,
    @Body({ schema: DeleteTermBody }) body: DeleteTermBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    await this.brands.delete(
      id,
      body.replacementId ?? null,
      metaOf(staff, request),
    );
  }
}

function metaOf(staff: StaffPrincipal, request: NodeRequest) {
  return { staffUserId: staff.staffId, ip: getClientInfo(request).ip };
}
