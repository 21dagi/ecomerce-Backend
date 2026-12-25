import { HttpStatus, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import { BrandsService } from './brands.service.js';
import type { CatalogWriteMeta } from './catalog-write.js';
import { CATALOG_CHANGED, type CatalogChangedEvent } from './catalog.events.js';
import { CategoriesService } from './categories.service.js';
import type { BindProductsBody } from './dto/bind-products.body.js';
import { ProductsRepository } from './products.repository.js';

@Injectable()
export class CatalogBindService {
  constructor(
    private readonly products: ProductsRepository,
    private readonly brands: BrandsService,
    private readonly categories: CategoriesService,
    private readonly events: EventEmitter2,
  ) {}

  listProducts() {
    return this.products.listForBind().then((items) => ({ items }));
  }

  async bind(body: BindProductsBody, meta: CatalogWriteMeta) {
    if (body.field === 'brandId') {
      await this.brands.requireBrand(body.termId);
    } else {
      await this.categories.requireCategory(body.termId);
    }

    const known = new Set(
      (await this.products.listForBind()).map((product) => product.id),
    );
    if (body.productIds.some((id) => !known.has(id))) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'One of the selected products was not found.',
      );
    }

    await this.products.bind(body.field, body.termId, body.productIds, meta);
    const event: CatalogChangedEvent = {
      entity: body.field === 'brandId' ? 'brand' : 'category',
      id: body.termId,
      action: 'bound',
    };
    this.events.emit(CATALOG_CHANGED, event);
    return { ok: true };
  }
}
