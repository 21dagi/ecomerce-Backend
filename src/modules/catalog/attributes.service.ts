import { HttpStatus, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import { isUniqueViolation } from '../../common/errors/postgres-error.js';
import {
  AttributesRepository,
  type AttributeAdmin,
} from './attributes.repository.js';
import type { CatalogWriteMeta } from './catalog-write.js';
import { CATALOG_CHANGED, type CatalogChangedEvent } from './catalog.events.js';
import type {
  CreateAttributeBody,
  PatchAttributeBody,
} from './dto/upsert-attribute.body.js';
import { slugify } from './slug.js';

@Injectable()
export class AttributesService {
  constructor(
    private readonly attributes: AttributesRepository,
    private readonly events: EventEmitter2,
  ) {}

  async listAdmin() {
    return { items: await this.attributes.listAdmin() };
  }

  async create(body: CreateAttributeBody, meta: CatalogWriteMeta) {
    const name = body.name.trim();
    await this.assertNameFree(name);
    const slug = await this.uniqueSlug(body.slug, name);
    const options = normalizeOptions(body.type, body.options ?? []);
    const categoryIds = await this.validCategoryIds(body.categoryIds ?? []);
    this.assertSelectOptions(body.type, options);

    try {
      const attribute = await this.attributes.create(
        {
          name,
          slug,
          type: body.type,
          unit: body.type === 'number' ? emptyToNull(body.unit) : null,
          required: body.required ?? false,
          filterable: body.filterable ?? false,
        },
        options,
        categoryIds,
        meta,
      );
      this.emit({ entity: 'attribute', id: attribute.id, action: 'created' });
      return { attribute };
    } catch (error) {
      throw uniqueAttributeError(error);
    }
  }

  async patch(id: string, body: PatchAttributeBody, meta: CatalogWriteMeta) {
    const current = await this.requireAttribute(id);
    const name = body.name?.trim() ?? current.name;
    if (body.name !== undefined) await this.assertNameFree(name, id);
    const slug =
      body.slug !== undefined || body.name !== undefined
        ? await this.uniqueSlug(body.slug ?? current.slug, name, id)
        : current.slug;
    const type = body.type ?? current.type;
    if (body.type !== undefined && body.type !== current.type) {
      await this.assertTypeChangeAllowed(current);
    }
    const options =
      body.options !== undefined || body.type !== undefined
        ? normalizeOptions(type, body.options ?? current.options)
        : current.options;
    this.assertSelectOptions(type, options);
    await this.assertRemovedOptionsUnused(current, options);
    const categoryIds =
      body.categoryIds === undefined
        ? undefined
        : await this.validCategoryIds(body.categoryIds);

    try {
      const attribute = await this.attributes.update(
        id,
        {
          name,
          slug,
          type,
          unit:
            type === 'number'
              ? body.unit === undefined
                ? emptyToNull(current.unit)
                : emptyToNull(body.unit)
              : null,
          required: body.required ?? current.required,
          filterable: body.filterable ?? current.filterable,
        },
        options,
        categoryIds,
        meta,
        current,
      );
      this.emit({ entity: 'attribute', id, action: 'updated' });
      return { attribute };
    } catch (error) {
      throw uniqueAttributeError(error);
    }
  }

  async delete(id: string, meta: CatalogWriteMeta) {
    const current = await this.requireAttribute(id);
    await this.attributes.delete(id, meta, current);
    this.emit({ entity: 'attribute', id, action: 'deleted' });
  }

  private async requireAttribute(id: string): Promise<AttributeAdmin> {
    const row = await this.attributes.findAdmin(id);
    if (!row) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'That attribute was not found.',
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
        'Enter an attribute name that can be used in a link.',
      );
    }
    if (await this.attributes.findBySlug(slug, exceptId)) {
      throw new AppError(
        ErrorCode.SLUG_IN_USE,
        HttpStatus.CONFLICT,
        'Another attribute uses this link name.',
      );
    }
    return slug;
  }

  private async assertNameFree(name: string, exceptId?: string) {
    if (await this.attributes.findByName(name, exceptId)) {
      throw new AppError(
        ErrorCode.NAME_IN_USE,
        HttpStatus.CONFLICT,
        'This attribute already exists.',
      );
    }
  }

  private async validCategoryIds(ids: string[]) {
    const unique = [...new Set(ids)];
    const existing = await this.attributes.existingCategoryIds(unique);
    if (existing.size !== unique.length) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'One of the selected categories was not found.',
      );
    }
    return unique;
  }

  private assertSelectOptions(type: AttributeAdmin['type'], options: string[]) {
    if (type === 'select' && options.length === 0) {
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        HttpStatus.BAD_REQUEST,
        'Add at least one option.',
      );
    }
  }

  private async assertTypeChangeAllowed(current: AttributeAdmin) {
    if (current.productCount > 0) {
      throw new AppError(
        ErrorCode.CONFLICT,
        HttpStatus.CONFLICT,
        'This attribute already has product values. Clear those values before changing the type.',
      );
    }
  }

  private async assertRemovedOptionsUnused(
    current: AttributeAdmin,
    nextOptions: string[],
  ) {
    if (current.type !== 'select') return;
    const kept = new Set(nextOptions);
    const removed = current.options.filter((option) => !kept.has(option));
    if (removed.length === 0) return;
    const used = new Set(
      (await this.attributes.valuesFor(current.id)).map((row) => row.value),
    );
    if (removed.some((option) => used.has(option))) {
      throw new AppError(
        ErrorCode.CONFLICT,
        HttpStatus.CONFLICT,
        'A product still uses an option you removed.',
      );
    }
  }

  private emit(event: CatalogChangedEvent) {
    this.events.emit(CATALOG_CHANGED, event);
  }
}

function normalizeOptions(
  type: AttributeAdmin['type'],
  options: string[],
): string[] {
  if (type !== 'select') return [];
  const seen = new Set<string>();
  const next: string[] = [];
  for (const option of options) {
    const value = option.trim();
    if (!value || seen.has(value)) continue;
    seen.add(value);
    next.push(value);
  }
  return next;
}

function emptyToNull(value: string | undefined): string | null {
  if (value === undefined) return null;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

function uniqueAttributeError(error: unknown): never {
  if (isUniqueViolation(error)) {
    throw new AppError(
      ErrorCode.SLUG_IN_USE,
      HttpStatus.CONFLICT,
      'Another attribute uses this link name.',
    );
  }
  throw error;
}
