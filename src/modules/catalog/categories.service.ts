import { HttpStatus, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import { isUniqueViolation } from '../../common/errors/postgres-error.js';
import { MediaService } from '../media/media.service.js';
import { AttributesRepository } from './attributes.repository.js';
import { CatalogCache } from './catalog.cache.js';
import { CATALOG_CHANGED, type CatalogChangedEvent } from './catalog.events.js';
import {
  localizedName,
  parseCatalogLocale,
  type CatalogLocale,
} from './catalog-locale.js';
import type { CatalogWriteMeta } from './catalog-write.js';
import {
  CategoryNavRepository,
  type CategoryNavAdmin,
} from './category-nav.repository.js';
import {
  CategoriesRepository,
  type CategoryAdmin,
} from './categories.repository.js';
import type {
  CreateCategoryBody,
  PatchCategoryBody,
} from './dto/upsert-category.body.js';
import {
  ProductsRepository,
  type PublicFilterAttribute,
} from './products.repository.js';
import { slugify } from './slug.js';

export type AdminCategory = {
  id: string;
  name: string;
  nameAm: string;
  nameOm: string;
  shortLabel: string;
  slug: string;
  parentId: string | null;
  description: string;
  featuredImageMediaId: string | null;
  featuredImage: string;
  featuredTitle: string;
  featuredHref: string;
  sortOrder: number;
  status: 'active' | 'hidden';
  attributeIds: string[];
  requiredOverrides: Record<string, boolean | null>;
  paymentMinutes: number | null;
  productCount: number;
  updatedAt: string;
};

export type CategoryPublicRow = Awaited<
  ReturnType<CategoriesRepository['listPublic']>
>[number];

export type PublicCategorySource = {
  rows: CategoryPublicRow[];
  navItems: CategoryNavAdmin[];
};

export type PublicCategoryNavItem = {
  id: string;
  kind: 'child' | 'recommended' | 'brand' | 'section_item';
  sectionTitle: string;
  label: string;
  blurb: string;
  query: string;
  href: string;
  image: string;
  brandName: string | null;
  brandSlug: string | null;
  brandLogo: string | null;
  sortOrder: number;
};

export type PublicCategory = {
  id: string;
  name: string;
  nameAm: string | null;
  nameOm: string | null;
  shortLabel: string;
  slug: string;
  parentId: string | null;
  description: string;
  featuredImage: string;
  featuredTitle: string;
  featuredHref: string;
  sortOrder: number;
  children: PublicCategory[];
  navItems: PublicCategoryNavItem[];
  attributes: PublicFilterAttribute[];
};

@Injectable()
export class CategoriesService {
  constructor(
    private readonly categories: CategoriesRepository,
    private readonly attributes: AttributesRepository,
    private readonly nav: CategoryNavRepository,
    private readonly products: ProductsRepository,
    private readonly media: MediaService,
    private readonly cache: CatalogCache,
    private readonly events: EventEmitter2,
  ) {}

  async listAdmin(): Promise<{
    items: AdminCategory[];
    storePaymentMinutes: number;
  }> {
    const rows = await this.categories.listAdmin();
    const images = await this.categories.featuredImageMap(
      rows.map((row) => row.id),
    );
    return {
      items: rows.map((row) => toAdminCategory(row, images.get(row.id))),
      storePaymentMinutes: await this.categories.storePaymentMinutes(),
    };
  }

  async listPublic(localeRaw?: string) {
    const locale = parseCatalogLocale(localeRaw);
    const source = await this.publicSource();
    const popularity = await this.products.listCategoryPopularity();
    const items = await Promise.all(
      source.rows
        .filter((row) => !row.parentId)
        .map((row) => this.toPublicCategory(row, source, locale)),
    );
    items.sort((left, right) => {
      const leftScore = popularity.get(left.id)?.score ?? 0;
      const rightScore = popularity.get(right.id)?.score ?? 0;
      return (
        rightScore - leftScore ||
        left.sortOrder - right.sortOrder ||
        left.name.localeCompare(right.name)
      );
    });
    return { items };
  }

  async listPublicFilters(slug: string, localeRaw?: string) {
    parseCatalogLocale(localeRaw);
    const cacheKey = slug || 'all';
    const cached =
      await this.cache.getPublicFilters<{ attributes: PublicFilterAttribute[] }>(
        cacheKey,
      );
    if (cached) return cached;
    const attributes = await this.products.listPublicFilters(
      slug === 'all' ? undefined : slug,
    );
    const payload = { attributes };
    await this.cache.setPublicFilters(cacheKey, payload);
    return payload;
  }

  private async publicSource(): Promise<PublicCategorySource> {
    const cached =
      await this.cache.getPublicCategories<PublicCategorySource>();
    if (cached?.rows && cached.navItems) return cached;
    const [rows, navItems] = await Promise.all([
      this.categories.listPublic(),
      this.nav.listPublic(),
    ]);
    const source = { rows, navItems };
    await this.cache.setPublicCategories(source);
    return source;
  }

  private async toPublicCategory(
    row: CategoryPublicRow,
    source: PublicCategorySource,
    locale: CatalogLocale,
  ): Promise<PublicCategory> {
    const children = source.rows.filter((child) => child.parentId === row.id);
    return {
      id: row.id,
      name: localizedName(locale, row.name, row.nameAm, row.nameOm),
      nameAm: row.nameAm,
      nameOm: row.nameOm,
      shortLabel: row.shortLabel?.trim() || row.name,
      slug: row.slug,
      parentId: row.parentId,
      description: row.description ?? '',
      featuredImage: row.featuredImage ?? '',
      featuredTitle: row.featuredTitle ?? '',
      featuredHref: row.featuredHref ?? '',
      sortOrder: row.sortOrder,
      children: await Promise.all(
        children.map((child) => this.toPublicCategory(child, source, locale)),
      ),
      navItems: source.navItems
        .filter((item) => item.categoryId === row.id)
        .map((item) => ({
          id: item.id,
          kind: item.kind as PublicCategoryNavItem['kind'],
          sectionTitle: item.sectionTitle ?? '',
          label: item.label,
          blurb: item.blurb ?? '',
          query: item.query ?? '',
          href: item.href ?? '',
          image: item.imageUrl,
          brandName: item.brandName,
          brandSlug: item.brandSlug,
          brandLogo: item.brandLogo,
          sortOrder: item.sortOrder,
        })),
      attributes: await this.products.listPublicFilters(row.slug),
    };
  }

  async create(
    body: CreateCategoryBody,
    meta: CatalogWriteMeta,
  ): Promise<{ category: AdminCategory }> {
    const name = body.name.trim();
    const parentId = body.parentId ?? null;
    await this.assertParent(parentId, null);
    await this.assertSiblingNameFree(name, parentId);
    const slug = await this.uniqueSlug(body.slug, name);
    const attributeIds = await this.validAttributeIds(body.attributeIds ?? []);
    const featuredImageMediaId = await this.resolveImage(
      body.featuredImageMediaId,
    );

    try {
      const row = await this.categories.create(
        {
          name,
          nameAm: emptyToNull(body.nameAm),
          nameOm: emptyToNull(body.nameOm),
          shortLabel: emptyToNull(body.shortLabel),
          slug,
          parentId,
          description: emptyToNull(body.description),
          featuredImageMediaId,
          featuredTitle: emptyToNull(body.featuredTitle),
          featuredHref: emptyToNull(body.featuredHref),
          status: body.status ?? 'active',
          paymentMinutes: body.paymentMinutes ?? null,
          sortOrder: body.sortOrder ?? (await this.categories.nextSortOrder()),
        },
        attributeIds,
        meta,
        body.requiredOverrides ?? {},
      );
      this.emit({ entity: 'category', id: row.id, action: 'created' });
      const images = await this.categories.featuredImageMap([row.id]);
      return { category: toAdminCategory(row, images.get(row.id)) };
    } catch (error) {
      throw uniqueCategoryError(error);
    }
  }

  async patch(
    id: string,
    body: PatchCategoryBody,
    meta: CatalogWriteMeta,
  ): Promise<{ category: AdminCategory }> {
    const current = await this.requireCategory(id);
    const name = body.name?.trim() ?? current.name;
    const parentId =
      body.parentId === undefined ? current.parentId : body.parentId;
    await this.assertParent(parentId, id);
    if (body.name !== undefined || body.parentId !== undefined) {
      await this.assertSiblingNameFree(name, parentId, id);
    }
    const slug =
      body.slug !== undefined || body.name !== undefined
        ? await this.uniqueSlug(body.slug ?? current.slug, name, id)
        : current.slug;
    const attributeIds =
      body.attributeIds === undefined
        ? undefined
        : await this.validAttributeIds(body.attributeIds);
    const featuredImageMediaId =
      body.featuredImageMediaId === undefined
        ? current.featuredImageMediaId
        : await this.resolveImage(body.featuredImageMediaId);

    try {
      const row = await this.categories.update(
        id,
        {
          name,
          nameAm:
            body.nameAm === undefined
              ? current.nameAm
              : emptyToNull(body.nameAm),
          nameOm:
            body.nameOm === undefined
              ? current.nameOm
              : emptyToNull(body.nameOm),
          shortLabel:
            body.shortLabel === undefined
              ? current.shortLabel
              : emptyToNull(body.shortLabel),
          slug,
          parentId,
          description:
            body.description === undefined
              ? current.description
              : emptyToNull(body.description),
          featuredImageMediaId,
          featuredTitle:
            body.featuredTitle === undefined
              ? current.featuredTitle
              : emptyToNull(body.featuredTitle),
          featuredHref:
            body.featuredHref === undefined
              ? current.featuredHref
              : emptyToNull(body.featuredHref),
          sortOrder: body.sortOrder ?? current.sortOrder,
          status: body.status ?? current.status,
          paymentMinutes:
            body.paymentMinutes === undefined
              ? current.paymentMinutes
              : body.paymentMinutes,
        },
        attributeIds,
        meta,
        current,
        body.requiredOverrides,
      );
      this.emit({ entity: 'category', id, action: 'updated' });
      const images = await this.categories.featuredImageMap([id]);
      return { category: toAdminCategory(row, images.get(id)) };
    } catch (error) {
      throw uniqueCategoryError(error);
    }
  }

  async delete(
    id: string,
    replacementId: string | null,
    meta: CatalogWriteMeta,
  ): Promise<void> {
    const current = await this.requireCategory(id);
    if (replacementId) {
      if (replacementId === id) {
        throw new AppError(
          ErrorCode.REPLACEMENT_INVALID,
          HttpStatus.BAD_REQUEST,
          'Choose a different category to move the products to.',
        );
      }
      if (!(await this.categories.findById(replacementId))) {
        throw new AppError(
          ErrorCode.NOT_FOUND,
          HttpStatus.NOT_FOUND,
          'The replacement category was not found.',
        );
      }
    }
    if (await this.categories.hasSalesHistory(id)) {
      throw new AppError(
        ErrorCode.CONFLICT,
        HttpStatus.CONFLICT,
        'This category is used by sales reports. Hide it instead of deleting it.',
      );
    }
    await this.categories.delete(id, replacementId, meta, current);
    this.emit({ entity: 'category', id, action: 'deleted' });
  }

  async requireCategory(id: string): Promise<CategoryAdmin> {
    const row = await this.categories.findAdmin(id);
    if (!row) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'That category was not found.',
      );
    }
    return row;
  }

  private async uniqueSlug(
    raw: string | undefined,
    name: string,
    exceptId?: string,
  ) {
    const slug = slugify(raw ?? '') || slugify(name);
    if (!slug) {
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        HttpStatus.BAD_REQUEST,
        'Enter a category name that can be used in a link.',
      );
    }
    if (await this.categories.findBySlug(slug, exceptId)) {
      throw new AppError(
        ErrorCode.SLUG_IN_USE,
        HttpStatus.CONFLICT,
        'Another category uses this link name.',
      );
    }
    return slug;
  }

  private async assertSiblingNameFree(
    name: string,
    parentId: string | null,
    exceptId?: string,
  ) {
    if (await this.categories.findSiblingByName(name, parentId, exceptId)) {
      throw new AppError(
        ErrorCode.NAME_IN_USE,
        HttpStatus.CONFLICT,
        'This category already exists.',
      );
    }
  }

  private async assertParent(
    parentId: string | null,
    categoryId: string | null,
  ) {
    if (!parentId) return;
    if (categoryId && parentId === categoryId) {
      throw new AppError(
        ErrorCode.CATEGORY_PARENT_INVALID,
        HttpStatus.BAD_REQUEST,
        'A category cannot be its own parent.',
      );
    }
    const parent = await this.categories.findById(parentId);
    if (!parent) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'The parent category was not found.',
      );
    }
    if (parent.parentId) {
      throw new AppError(
        ErrorCode.CATEGORY_PARENT_INVALID,
        HttpStatus.BAD_REQUEST,
        'A subcategory must sit under a top-level category.',
      );
    }
    if (categoryId && (await this.categories.hasChildren(categoryId))) {
      throw new AppError(
        ErrorCode.CATEGORY_PARENT_INVALID,
        HttpStatus.BAD_REQUEST,
        'A category with subcategories must stay top level.',
      );
    }
  }

  private async resolveImage(mediaId: string | null | undefined) {
    if (mediaId === undefined) return null;
    if (!mediaId) return null;
    const media = await this.media.requirePublicImage(mediaId);
    return media.id;
  }

  private async validAttributeIds(ids: string[]) {
    const unique = [...new Set(ids)];
    const existing = await this.attributes.existingIds(unique);
    if (existing.size !== unique.length) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'One of the selected attributes was not found.',
      );
    }
    return unique;
  }

  private emit(event: CatalogChangedEvent) {
    this.events.emit(CATALOG_CHANGED, event);
  }
}

function toAdminCategory(
  row: CategoryAdmin,
  image?: { featuredImageMediaId: string | null; featuredImage: string },
): AdminCategory {
  return {
    id: row.id,
    name: row.name,
    nameAm: row.nameAm ?? '',
    nameOm: row.nameOm ?? '',
    shortLabel: row.shortLabel ?? '',
    slug: row.slug,
    parentId: row.parentId,
    description: row.description ?? '',
    featuredImageMediaId:
      image?.featuredImageMediaId ?? row.featuredImageMediaId,
    featuredImage: image?.featuredImage ?? '',
    featuredTitle: row.featuredTitle ?? '',
    featuredHref: row.featuredHref ?? '',
    sortOrder: row.sortOrder,
    status: row.status,
    attributeIds: row.attributeIds,
    requiredOverrides: row.requiredOverrides,
    paymentMinutes: row.paymentMinutes,
    productCount: row.productCount,
    updatedAt: row.updatedAt.toISOString(),
  };
}

function emptyToNull(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

function uniqueCategoryError(error: unknown): never {
  if (isUniqueViolation(error)) {
    throw new AppError(
      ErrorCode.SLUG_IN_USE,
      HttpStatus.CONFLICT,
      'Another category uses this link name.',
    );
  }
  throw error;
}
