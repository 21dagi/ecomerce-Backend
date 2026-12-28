import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module.js';
import { StockHoldsModule } from '../stock-holds/stock-holds.module.js';
import { CartCache } from './cart.cache.js';
import { CartController } from './cart.controller.js';
import { CartOwnerService } from './cart-owner.service.js';
import { CartRepository } from './cart.repository.js';
import { CartService } from './cart.service.js';
import { GuestCartCookie } from './guest-cart.cookie.js';

/** Guest Redis carts, signed-in Postgres carts, and merge on login. */
@Module({
  imports: [IdentityModule, StockHoldsModule],
  controllers: [CartController],
  providers: [
    CartCache,
    CartRepository,
    GuestCartCookie,
    CartOwnerService,
    CartService,
  ],
  exports: [CartService, CartOwnerService, CartRepository, CartCache],
})
export class CartModule {}
