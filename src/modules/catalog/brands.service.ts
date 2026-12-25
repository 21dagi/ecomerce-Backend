import { HttpStatus, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import { isUniqueViolation } from '../../common/errors/postgres-error.js';
import { MediaService } from '../media/media.service.js';
import { BrandsRepository, type BrandRow } from './brands.repository.js';
import { CatalogCache } from './catalog.cache.js';
import { CATALOG_CHANGED, type CatalogChangedEvent } from './catalog.events.js';
import {
  localizedName,
  parseCatalogLocale,
} from './catalog-locale.js';
import type { CatalogWriteMeta } from './catalog-write.js';
import type {
  CreateBrandBody,
  PatchBrandBody,
} from './dto/upsert-brand.body.js';
import { slugify } from './slug.js';

export type AdminBrand = {
  id: string;
  name: string;
  slug: string;
  logo: string | null;
  logoMediaId: string | null;
  website: string;
  country: string;
  description: string;
  status: 'active' | 'hidden';
  featured: boolean;
  productCount: number;
  updatedAt: string;
};

@Injectable()
export class BrandsService {
  constructor(
    private readonly brands: BrandsRepository,
    private readonly media: MediaService,
    private readonly cache: CatalogCache,
    private readonly events: EventEmitter2,
  ) {}

  async listAdmin(): Promise<{ items: AdminBrand[] }> {
    const rows = await this.brands.listAdmin();
    return { items: rows.map(toAdminBrand) };
  }

  async listPublic(localeRaw?: string) {
    const locale = parseCatalogLocale(localeRaw);
    const cached = await this.cache.getPublicBrands<
      Awaited<ReturnType<BrandsRepository['listPublic']>>
    >();
    const rows = Array.isArray(cached)
      ? cached
      : await this.brands.listPublic();
    if (!Array.isArray(cached)) await this.cache.setPublicBrands(rows);
    return {
      items: rows.map((row) => ({
        id: row.id,
        name: localizedName(locale, row.name, row.nameAm, row.nameOm),
        slug: row.slug,
        logo: row.logoUrl,
        featured: row.featured,
      })),
    };
  }

  async create(
    body: CreateBrandBody,
    meta: CatalogWriteMeta,
  ): Promise<{ brand: AdminBrand }> {
    const name = body.name.trim();
    await this.assertNameFree(name);
    const slug = await this.uniqueSlug(body.slug, name);
    const logo = await this.resolveLogo(body.logoMediaId, body.logoUrl);

    try {
      const row = await this.brands.create(
        {
          name,
          slug,
          logoMediaId: logo.logoMediaId,
          logoUrl: logo.logoUrl,
          website: emptyToNull(body.website),
          country: emptyToNull(body.country),
          description: emptyToNull(body.description),
          status: body.status ?? 'active',
          featured: body.featured ?? false,
        },
        meta,
      );
      this.emit({ entity: 'brand', id: row.id, action: 'created' });
      return { brand: toAdminBrand({ ...row, productCount: 0 }) };
    } catch (error) {
      throw uniqueBrandError(error);
    }
  }

  async patch(
    id: string,
    body: PatchBrandBody,
    meta: CatalogWriteMeta,
  ): Promise<{ brand: AdminBrand }> {
    const current = await this.requireBrand(id);
    const name = body.name?.trim() ?? current.name;
    if (body.name !== undefined) await this.assertNameFree(name, id);
    const slug =
      body.slug !== undefined || body.name !== undefined
        ? await this.uniqueSlug(body.slug ?? current.slug, name, id)
        : current.slug;

    const logo =
      body.logoMediaId !== undefined || body.logoUrl !== undefined
        ? await this.resolveLogo(body.logoMediaId, body.logoUrl)
        : { logoMediaId: current.logoMediaId, logoUrl: current.logoUrl };

    try {
      const row = await this.brands.update(
        id,
        {
          name,
          slug,
          logoMediaId: logo.logoMediaId,
          logoUrl: logo.logoUrl,
          website:
            body.website === undefined
              ? current.website
              : emptyToNull(body.website),
          country:
            body.country === undefined
              ? current.country
              : emptyToNull(body.country),
          description:
            body.description === undefined
              ? current.description
              : emptyToNull(body.description),
          status: body.status ?? current.status,
          featured: body.featured ?? current.featured,
        },
        meta,
        current,
      );
      this.emit({ entity: 'brand', id, action: 'updated' });
      return {
        brand: toAdminBrand({
          ...row,
          productCount: await this.brands.countProducts(id),
        }),
      };
    } catch (error) {
      throw uniqueBrandError(error);
    }
  }

  async delete(
    id: string,
    replacementId: string | null,
    meta: CatalogWriteMeta,
  ): Promise<void> {
    const current = await this.requireBrand(id);
    if (replacementId) {
      if (replacementId === id) {
        throw new AppError(
          ErrorCode.REPLACEMENT_INVALID,
          HttpStatus.BAD_REQUEST,
          'Choose a different brand to move the products to.',
        );
      }
      if (!(await this.brands.findById(replacementId))) {
        throw new AppError(
          ErrorCode.NOT_FOUND,
          HttpStatus.NOT_FOUND,
          'The replacement brand was not found.',
        );
      }
    }
    await this.brands.delete(id, replacementId, meta, current);
    this.emit({ entity: 'brand', id, action: 'deleted' });
  }

  async requireBrand(id: string): Promise<BrandRow> {
    const row = await this.brands.findById(id);
    if (!row) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'That brand was not found.',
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
        'Enter a brand name that can be used in a link.',
      );
    }
    if (await this.brands.findBySlug(slug, exceptId)) {
      throw new AppError(
        ErrorCode.SLUG_IN_USE,
        HttpStatus.CONFLICT,
        'Another brand uses this link name.',
      );
    }
    return slug;
  }

  private async assertNameFree(name: string, exceptId?: string) {
    if (await this.brands.findByName(name, exceptId)) {
      throw new AppError(
        ErrorCode.NAME_IN_USE,
        HttpStatus.CONFLICT,
        'This brand already exists.',
      );
    }
  }

  private async resolveLogo(
    logoMediaId: string | null | undefined,
    logoUrl: string | null | undefined,
  ) {
    if (logoMediaId) {
      const media = await this.media.requirePublicImage(logoMediaId);
      return { logoMediaId: media.id, logoUrl: media.url };
    }
    if (logoMediaId === null || logoUrl === null || logoUrl === '') {
      return { logoMediaId: null, logoUrl: null };
    }
    if (logoUrl) {
      if (logoUrl.startsWith('data:')) {
        throw new AppError(
          ErrorCode.BAD_REQUEST,
          HttpStatus.BAD_REQUEST,
          'Upload the logo before saving the brand.',
        );
      }
      return { logoMediaId: null, logoUrl };
    }
    return { logoMediaId: null, logoUrl: null };
  }

  private emit(event: CatalogChangedEvent) {
    this.events.emit(CATALOG_CHANGED, event);
  }
}

function toAdminBrand(row: BrandRow & { productCount: number }): AdminBrand {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    logo: row.logoUrl,
    logoMediaId: row.logoMediaId,
    website: row.website ?? '',
    country: row.country ?? '',
    description: row.description ?? '',
    status: row.status,
    featured: row.featured,
    productCount: row.productCount,
    updatedAt: row.updatedAt.toISOString(),
  };
}

function emptyToNull(value: string | undefined): string | null {
  if (value === undefined) return null;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

function uniqueBrandError(error: unknown): never {
  if (isUniqueViolation(error)) {
    throw new AppError(
      ErrorCode.SLUG_IN_USE,
      HttpStatus.CONFLICT,
      'Another brand uses this link name.',
    );
  }
  throw error;
}
