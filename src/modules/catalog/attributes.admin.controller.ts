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
import { AttributesService } from './attributes.service.js';
import { UuidParam } from './dto/uuid.param.js';
import {
  CreateAttributeBody,
  PatchAttributeBody,
} from './dto/upsert-attribute.body.js';

@Controller('admin/attributes')
export class AttributesAdminController {
  constructor(private readonly attributes: AttributesService) {}

  /**
   * List attributes.
   *
   * With their options and the categories that use them.
   */
  @Get()
  @StaffAuth('products.read')
  list() {
    return this.attributes.listAdmin();
  }

  /**
   * Create an attribute.
   *
   * A `select` attribute needs at least one option.
   */
  @Post()
  @StaffAuth('attributes.write')
  create(
    @Body({ schema: CreateAttributeBody }) body: CreateAttributeBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.attributes.create(body, metaOf(staff, request));
  }

  /**
   * Change an attribute.
   *
   * Only the fields you send are changed.
   */
  @Patch(':id')
  @StaffAuth('attributes.write')
  patch(
    @Param('id', { schema: UuidParam }) id: UuidParam,
    @Body({ schema: PatchAttributeBody }) body: PatchAttributeBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.attributes.patch(id, body, metaOf(staff, request));
  }

  /** Delete an attribute. */
  @Delete(':id')
  @StaffAuth('attributes.write')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @Param('id', { schema: UuidParam }) id: UuidParam,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    await this.attributes.delete(id, metaOf(staff, request));
  }
}

function metaOf(staff: StaffPrincipal, request: NodeRequest) {
  return { staffUserId: staff.staffId, ip: getClientInfo(request).ip };
}
