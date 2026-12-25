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
import { CatalogBindService } from './catalog-bind.service.js';
import { BindProductsBody } from './dto/bind-products.body.js';
import { UuidParam } from './dto/uuid.param.js';
import { UpdatePricesBody } from './dto/update-prices.body.js';
import {
  BulkProductsBody,
  CreateProductBody,
  PatchProductBody,
} from './dto/upsert-product.body.js';
import { ProductsPricingService } from './products-pricing.service.js';
import { ProductsService } from './products.service.js';

@Controller('admin/products')
export class ProductsAdminController {
  constructor(
    private readonly products: ProductsService,
    private readonly pricing: ProductsPricingService,
    private readonly bind: CatalogBindService,
  ) {}

  @Get()
  @StaffAuth('products.read')
  list() {
    return this.products.listAdmin();
  }

  @Post()
  @StaffAuth('products.write')
  create(
    @Body({ schema: CreateProductBody }) body: CreateProductBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.products.create(body, metaOf(staff, request));
  }

  @Post('bind')
  @StaffAuth('products.write')
  bindProducts(
    @Body({ schema: BindProductsBody }) body: BindProductsBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.bind.bind(body, metaOf(staff, request));
  }

  @Post('bulk')
  @StaffAuth('products.write')
  bulk(
    @Body({ schema: BulkProductsBody }) body: BulkProductsBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.products.bulk(body, metaOf(staff, request));
  }

  @Patch('prices')
  @StaffAuth('pricing.write')
  updatePrices(
    @Body({ schema: UpdatePricesBody }) body: UpdatePricesBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.pricing.update(body, metaOf(staff, request));
  }

  @Get(':id')
  @StaffAuth('products.read')
  get(@Param('id', { schema: UuidParam }) id: UuidParam) {
    return this.products.getAdmin(id);
  }

  @Patch(':id')
  @StaffAuth('products.write')
  patch(
    @Param('id', { schema: UuidParam }) id: UuidParam,
    @Body({ schema: PatchProductBody }) body: PatchProductBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.products.patch(id, body, metaOf(staff, request));
  }

  @Post(':id/duplicate')
  @StaffAuth('products.write')
  duplicate(
    @Param('id', { schema: UuidParam }) id: UuidParam,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.products.duplicate(id, metaOf(staff, request));
  }

  @Delete(':id')
  @StaffAuth('products.write')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @Param('id', { schema: UuidParam }) id: UuidParam,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    await this.products.remove(id, metaOf(staff, request));
  }
}

function metaOf(staff: StaffPrincipal, request: NodeRequest) {
  return { staffUserId: staff.staffId, ip: getClientInfo(request).ip };
}
