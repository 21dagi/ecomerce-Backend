import { Body, Controller, Get, Param, Post, Query, Req } from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { getClientInfo } from '../../common/http/client-info.js';
import { StaffAuth } from '../identity/access/access.decorators.js';
import type { StaffPrincipal } from '../identity/access/access.types.js';
import { CurrentStaff } from '../identity/access/current-principal.decorators.js';
import {
  ProductHistoryQuery,
  ProductIdParam,
} from './dto/product-history.query.js';
import { RestockBody } from './dto/restock.body.js';
import {
  RestockBrandsQuery,
  RestockProductsQuery,
} from './dto/restock.query.js';
import { ProductHistoryService } from './product-history.service.js';
import { RestockService } from './restock.service.js';

@Controller('admin/inventory')
export class RestockAdminController {
  constructor(
    private readonly restocks: RestockService,
    private readonly history: ProductHistoryService,
  ) {}

  /**
   * Brands to restock.
   *
   * The brands of one category.
   */
  @Get('restock/brands')
  @StaffAuth('inventory.adjust')
  brands(@Query({ schema: RestockBrandsQuery }) query: RestockBrandsQuery) {
    return this.restocks.brands(query.categoryId);
  }

  /** Products to restock. */
  @Get('restock/products')
  @StaffAuth('inventory.adjust')
  products(
    @Query({ schema: RestockProductsQuery }) query: RestockProductsQuery,
  ) {
    return this.restocks.products(query);
  }

  /** Past deliveries from suppliers. */
  @Get('receipts')
  @StaffAuth('products.read')
  receipts() {
    return this.restocks.receipts();
  }

  /**
   * Receive goods.
   *
   * Adds units to several products. Sending the same `requestId` again adds
   * nothing.
   */
  @Post('receipts')
  @StaffAuth('inventory.adjust')
  restock(
    @Body({ schema: RestockBody }) body: RestockBody,
    @CurrentStaff() staff: StaffPrincipal,
    @Req() request: NodeRequest,
  ) {
    return this.restocks.restock(body, {
      staffUserId: staff.staffId,
      ip: getClientInfo(request).ip,
    });
  }

  /** Stock history of one product. */
  @Get('products/:id/history')
  @StaffAuth('products.read')
  productHistory(
    @Param('id', { schema: ProductIdParam }) id: ProductIdParam,
    @Query({ schema: ProductHistoryQuery }) query: ProductHistoryQuery,
    @CurrentStaff() staff: StaffPrincipal,
  ) {
    return this.history.get(id, query, staff.permissions.has('orders.read'));
  }
}
