import { Controller, Get, Param, Query } from '@nestjs/common';
import { Public } from '../identity/access/access.decorators.js';
import { BrandsService } from './brands.service.js';
import { CategoriesService } from './categories.service.js';
import { CatalogLocaleQuery } from './dto/catalog-locale.query.js';
import { CategorySlugParam } from './dto/category-slug.param.js';
import { ListProductsQuery } from './dto/list-products.query.js';
import { ProductSlugParam } from './dto/product-slug.param.js';
import { ProductsService } from './products.service.js';

/** Storefront term and product reads. Admin writes live on `/admin/*`. */
@Controller()
export class CatalogPublicController {
  constructor(
    private readonly brands: BrandsService,
    private readonly categories: CategoriesService,
    private readonly products: ProductsService,
  ) {}

  @Get('brands')
  @Public()
  listBrands(
    @Query({ schema: CatalogLocaleQuery }) query: CatalogLocaleQuery,
  ) {
    return this.brands.listPublic(query.locale);
  }

  @Get('categories')
  @Public()
  listCategories(
    @Query({ schema: CatalogLocaleQuery }) query: CatalogLocaleQuery,
  ) {
    return this.categories.listPublic(query.locale);
  }

  @Get('categories/:slug/filters')
  @Public()
  listCategoryFilters(
    @Param('slug', { schema: CategorySlugParam }) slug: CategorySlugParam,
    @Query({ schema: CatalogLocaleQuery }) query: CatalogLocaleQuery,
  ) {
    return this.categories.listPublicFilters(slug, query.locale);
  }

  @Get('products')
  @Public()
  listProducts(@Query({ schema: ListProductsQuery }) query: ListProductsQuery) {
    return this.products.listPublic(query);
  }

  @Get('products/:slug/related')
  @Public()
  listRelated(
    @Param('slug', { schema: ProductSlugParam }) slug: ProductSlugParam,
    @Query({ schema: CatalogLocaleQuery }) query: CatalogLocaleQuery,
  ) {
    return this.products.listPublicRelated(slug, query.locale);
  }

  @Get('products/:slug')
  @Public()
  getProduct(
    @Param('slug', { schema: ProductSlugParam }) slug: ProductSlugParam,
    @Query({ schema: CatalogLocaleQuery }) query: CatalogLocaleQuery,
  ) {
    return this.products.getPublic(slug, query.locale);
  }
}
