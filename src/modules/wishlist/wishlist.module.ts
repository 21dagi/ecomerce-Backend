import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { WishlistController } from './wishlist.controller.js';
import { WishlistService } from './wishlist.service.js';

/** Signed-in wishlist. Guests keep the device list. */
@Module({
  imports: [CatalogModule],
  controllers: [WishlistController],
  providers: [WishlistService],
})
export class WishlistModule {}
