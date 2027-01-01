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
import { CategoriesService } from './categories.service.js';
import { DeleteTermBody } from './dto/delete-term.body.js';
import { UuidParam } from './dto/uuid.param.js';
import {
  CreateCategoryBody,
  PatchCategoryBody,
} from './dto/upsert-category.body.js';

@Controller('admin/categories')
export class CategoriesAdminController {
  constructor(private readonly categories: CategoriesService) {}

  /**
   * List categories.
   *
   * Hidden ones too.
   */
  @Get()
  @StaffAuth('products.read')
  list() {
    return this.categories.listAdmin();
  }

  /**
   * Create a category.
   *
   * `paymentMinutes` is the time customers have to pay for orders from this
   * category. Left out: the store setting.
   */
  @Post()
  @StaffAuth('categories.write')
  create(
    @Body({ schema: CreateCategoryBody }) body: CreateCategoryBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.categories.create(body, metaOf(staff, request));
  }

  /**
   * Change a category.
   *
   * Only the fields you send are changed.
   */
  @Patch(':id')
  @StaffAuth('categories.write')
  patch(
    @Param('id', { schema: UuidParam }) id: UuidParam,
    @Body({ schema: PatchCategoryBody }) body: PatchCategoryBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.categories.patch(id, body, metaOf(staff, request));
  }

  /**
   * Delete a category.
   *
   * Its products move to the category in `replacementId`, or have no category.
   */
  @Delete(':id')
  @StaffAuth('categories.write')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @Param('id', { schema: UuidParam }) id: UuidParam,
    @Body({ schema: DeleteTermBody }) body: DeleteTermBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    await this.categories.delete(
      id,
      body.replacementId ?? null,
      metaOf(staff, request),
    );
  }
}

function metaOf(staff: StaffPrincipal, request: NodeRequest) {
  return { staffUserId: staff.staffId, ip: getClientInfo(request).ip };
}
