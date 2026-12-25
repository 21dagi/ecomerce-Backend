import { Module } from '@nestjs/common';
import { InventoryModule } from '../inventory/inventory.module.js';
import { MediaModule } from '../media/media.module.js';
import { SearchModule } from '../search/search.module.js';
import { AttributesAdminController } from './attributes.admin.controller.js';
import { AttributesRepository } from './attributes.repository.js';
import { AttributesService } from './attributes.service.js';
import { BrandsAdminController } from './brands.admin.controller.js';
import { BrandsRepository } from './brands.repository.js';
import { BrandsService } from './brands.service.js';
import { CatalogBindService } from './catalog-bind.service.js';
import { CatalogCache } from './catalog.cache.js';
import { CatalogListeners } from './catalog.listeners.js';
import { CatalogPublicController } from './catalog.public.controller.js';
import { HotDealsPublicController } from './hot-deals.public.controller.js';
import { HotDealsRepository } from './hot-deals.repository.js';
import { HotDealsService } from './hot-deals.service.js';
import { CategoryNavAdminController } from './category-nav.admin.controller.js';
import { CategoryNavRepository } from './category-nav.repository.js';
import { CategoryNavService } from './category-nav.service.js';
import { CategoriesAdminController } from './categories.admin.controller.js';
import { CategoriesRepository } from './categories.repository.js';
import { CategoriesService } from './categories.service.js';
import { ProductsAdminController } from './products.admin.controller.js';
import { ProductsPricingService } from './products-pricing.service.js';
import { ProductsRepository } from './products.repository.js';
import { ProductsService } from './products.service.js';

/** Brands, categories, attributes, products, variants and catalog cache invalidation. */
@Module({
  imports: [MediaModule, InventoryModule, SearchModule],
  controllers: [
    CatalogPublicController,
    HotDealsPublicController,
    BrandsAdminController,
    CategoriesAdminController,
    CategoryNavAdminController,
    AttributesAdminController,
    ProductsAdminController,
  ],
  providers: [
    CatalogCache,
    CatalogListeners,
    BrandsRepository,
    BrandsService,
    CategoriesRepository,
    CategoriesService,
    CategoryNavRepository,
    CategoryNavService,
    AttributesRepository,
    AttributesService,
    ProductsRepository,
    ProductsService,
    HotDealsRepository,
    HotDealsService,
    ProductsPricingService,
    CatalogBindService,
  ],
  exports: [ProductsRepository],
})
export class CatalogModule {}
