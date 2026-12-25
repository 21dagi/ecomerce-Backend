import { HttpStatus, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import { MediaService } from '../media/media.service.js';
import { BrandsRepository } from './brands.repository.js';
import { CATALOG_CHANGED, type CatalogChangedEvent } from './catalog.events.js';
import type { CatalogWriteMeta } from './catalog-write.js';
import {
  CategoryNavRepository,
  type CategoryNavAdmin,
} from './category-nav.repository.js';
import { CategoriesService } from './categories.service.js';
import type {
  CreateCategoryNavBody,
  PatchCategoryNavBody,
} from './dto/upsert-category-nav.body.js';

export type AdminCategoryNavItem = {
  id: string;
  categoryId: string;
  kind: 'child' | 'recommended' | 'brand' | 'section_item';
  sectionTitle: string;
  label: string;
  blurb: string;
  query: string;
  href: string;
  imageMediaId: string | null;
  imageUrl: string;
  brandId: string | null;
  brandName: string | null;
  sortOrder: number;
  isActive: boolean;
  updatedAt: string;
};

@Injectable()
export class CategoryNavService {
  constructor(
    private readonly nav: CategoryNavRepository,
    private readonly categories: CategoriesService,
    private readonly brands: BrandsRepository,
    private readonly media: MediaService,
    private readonly events: EventEmitter2,
  ) {}

  async listAdmin(categoryId: string): Promise<{ items: AdminCategoryNavItem[] }> {
    await this.categories.requireCategory(categoryId);
    const rows = await this.nav.listByCategory(categoryId);
    return { items: rows.map(toAdminNavItem) };
  }

  async create(
    categoryId: string,
    body: CreateCategoryNavBody,
    meta: CatalogWriteMeta,
  ): Promise<{ item: AdminCategoryNavItem }> {
    await this.categories.requireCategory(categoryId);
    const imageMediaId = await this.resolveImage(body.imageMediaId);
    await this.assertBrand(body.brandId);
    const row = await this.nav.create(
      {
        categoryId,
        kind: body.kind,
        sectionTitle: emptyToNull(body.sectionTitle),
        label: body.label.trim(),
        blurb: emptyToNull(body.blurb),
        query: emptyToNull(body.query),
        href: emptyToNull(body.href),
        imageMediaId,
        brandId: body.brandId ?? null,
        sortOrder: body.sortOrder ?? (await this.nav.nextSortOrder(categoryId)),
        isActive: body.isActive ?? true,
      },
      meta,
    );
    this.emit({ entity: 'category', id: categoryId, action: 'updated' });
    const saved = await this.nav.findById(row.id);
    return { item: toAdminNavItem(saved!) };
  }

  async patch(
    id: string,
    body: PatchCategoryNavBody,
    meta: CatalogWriteMeta,
  ): Promise<{ item: AdminCategoryNavItem }> {
    const current = await this.requireItem(id);
    const imageMediaId =
      body.imageMediaId === undefined
        ? current.imageMediaId
        : await this.resolveImage(body.imageMediaId);
    if (body.brandId !== undefined) await this.assertBrand(body.brandId);
    await this.nav.update(
      id,
      {
        kind: body.kind ?? current.kind,
        sectionTitle:
          body.sectionTitle === undefined
            ? current.sectionTitle
            : emptyToNull(body.sectionTitle),
        label: body.label?.trim() ?? current.label,
        blurb: body.blurb === undefined ? current.blurb : emptyToNull(body.blurb),
        query: body.query === undefined ? current.query : emptyToNull(body.query),
        href: body.href === undefined ? current.href : emptyToNull(body.href),
        imageMediaId,
        brandId: body.brandId === undefined ? current.brandId : body.brandId,
        sortOrder: body.sortOrder ?? current.sortOrder,
        isActive: body.isActive ?? current.isActive,
      },
      meta,
      current,
    );
    this.emit({ entity: 'category', id: current.categoryId, action: 'updated' });
    const saved = await this.nav.findById(id);
    return { item: toAdminNavItem(saved!) };
  }

  async delete(id: string, meta: CatalogWriteMeta): Promise<void> {
    const current = await this.requireItem(id);
    await this.nav.delete(id, meta, current);
    this.emit({ entity: 'category', id: current.categoryId, action: 'updated' });
  }

  private async requireItem(id: string): Promise<CategoryNavAdmin> {
    const row = await this.nav.findById(id);
    if (!row) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'That menu item was not found.',
      );
    }
    return row;
  }

  private async resolveImage(mediaId: string | null | undefined) {
    if (!mediaId) return null;
    const media = await this.media.requirePublicImage(mediaId);
    return media.id;
  }

  private async assertBrand(brandId: string | null | undefined) {
    if (!brandId) return;
    if (!(await this.brands.findById(brandId))) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'That brand was not found.',
      );
    }
  }

  private emit(event: CatalogChangedEvent) {
    this.events.emit(CATALOG_CHANGED, event);
  }
}

function toAdminNavItem(row: CategoryNavAdmin): AdminCategoryNavItem {
  const kind = row.kind as AdminCategoryNavItem['kind'];
  return {
    id: row.id,
    categoryId: row.categoryId,
    kind,
    sectionTitle: row.sectionTitle ?? '',
    label: row.label,
    blurb: row.blurb ?? '',
    query: row.query ?? '',
    href: row.href ?? '',
    imageMediaId: row.imageMediaId,
    imageUrl: row.imageUrl,
    brandId: row.brandId,
    brandName: row.brandName,
    sortOrder: row.sortOrder,
    isActive: row.isActive,
    updatedAt: row.updatedAt.toISOString(),
  };
}

function emptyToNull(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}
