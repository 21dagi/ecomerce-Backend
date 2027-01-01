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
import { CategoryNavService } from './category-nav.service.js';
import { UuidParam } from './dto/uuid.param.js';
import {
  CreateCategoryNavBody,
  PatchCategoryNavBody,
} from './dto/upsert-category-nav.body.js';

@Controller('admin')
export class CategoryNavAdminController {
  constructor(private readonly nav: CategoryNavService) {}

  /**
   * List menu items of a category.
   *
   * What the shop's menu shows when the category is open.
   */
  @Get('categories/:id/nav-items')
  @StaffAuth('products.read')
  list(@Param('id', { schema: UuidParam }) id: UuidParam) {
    return this.nav.listAdmin(id);
  }

  /** Add a menu item. */
  @Post('categories/:id/nav-items')
  @StaffAuth('categories.write')
  create(
    @Param('id', { schema: UuidParam }) id: UuidParam,
    @Body({ schema: CreateCategoryNavBody }) body: CreateCategoryNavBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.nav.create(id, body, metaOf(staff, request));
  }

  /**
   * Change a menu item.
   *
   * Only the fields you send are changed.
   */
  @Patch('category-nav-items/:id')
  @StaffAuth('categories.write')
  patch(
    @Param('id', { schema: UuidParam }) id: UuidParam,
    @Body({ schema: PatchCategoryNavBody }) body: PatchCategoryNavBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.nav.patch(id, body, metaOf(staff, request));
  }

  /** Delete a menu item. */
  @Delete('category-nav-items/:id')
  @StaffAuth('categories.write')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @Param('id', { schema: UuidParam }) id: UuidParam,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    await this.nav.delete(id, metaOf(staff, request));
  }
}

function metaOf(staff: StaffPrincipal, request: NodeRequest) {
  return { staffUserId: staff.staffId, ip: getClientInfo(request).ip };
}
