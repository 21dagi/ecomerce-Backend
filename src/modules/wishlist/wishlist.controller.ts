import { Controller, Delete, Get, Param, Put } from '@nestjs/common';
import { CustomerAuth } from '../identity/access/access.decorators.js';
import type { CustomerPrincipal } from '../identity/access/access.types.js';
import { CurrentCustomer } from '../identity/access/current-principal.decorators.js';
import { UuidParam } from '../cart/dto/uuid.param.js';
import { WishlistService } from './wishlist.service.js';

@Controller('me/wishlist')
export class WishlistController {
  constructor(private readonly wishlist: WishlistService) {}

  /** List my wishlist. */
  @Get()
  @CustomerAuth()
  list(@CurrentCustomer() customer: CustomerPrincipal) {
    return this.wishlist.list(customer.customerId);
  }

  /** Save a product. */
  @Put(':productId')
  @CustomerAuth()
  add(
    @CurrentCustomer() customer: CustomerPrincipal,
    @Param('productId', { schema: UuidParam }) productId: string,
  ) {
    return this.wishlist.add(customer.customerId, productId);
  }

  /** Remove a product. */
  @Delete(':productId')
  @CustomerAuth()
  remove(
    @CurrentCustomer() customer: CustomerPrincipal,
    @Param('productId', { schema: UuidParam }) productId: string,
  ) {
    return this.wishlist.remove(customer.customerId, productId);
  }
}
