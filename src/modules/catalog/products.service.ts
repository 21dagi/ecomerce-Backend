import { HttpStatus, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { addMoney, compareMoney, toMoney } from '../../common/money/etb.js';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import { isUniqueViolation } from '../../common/errors/postgres-error.js';
import type { Transaction } from '../../database/database.client.js';
import { InventoryService } from '../inventory/inventory.service.js';
import type { LockedStock } from '../inventory/inventory.repository.js';
import { MediaService } from '../media/media.service.js';
import {
  AttributesRepository,
  type AttributeAdmin,
} from './attributes.repository.js';
import { BrandsService } from './brands.service.js';
import type { CatalogWriteMeta } from './catalog-write.js';
import { CatalogCache } from './catalog.cache.js';
import { CATALOG_CHANGED, type CatalogChangedEvent } from './catalog.events.js';
import { CategoriesService } from './categories.service.js';
import { SearchService } from '../search/search.service.js';
import type { ListProductsQuery } from './dto/list-products.query.js';
import type {
  BulkProductsBody,
  CreateProductBody,
  PatchProductBody,
} from './dto/upsert-product.body.js';
import {
  ProductsRepository,
  type ChildrenWrite,
  type ProductAdmin,
  type ProductRow,
  type ProductWrite,
  type PublicProduct,
  type PublicProductQuery,
} from './products.repository.js';
import { createHash } from 'node:crypto';
import { slugify } from './slug.js';

@Injectable()
export class ProductsService {
  constructor(
    private readonly products: ProductsRepository,
    private readonly brands: BrandsService,
    private readonly categories: CategoriesService,
    private readonly attributes: AttributesRepository,
    private readonly media: MediaService,
    private readonly inventory: InventoryService,
    private readonly events: EventEmitter2,
    private readonly cache: CatalogCache,
    private readonly search: SearchService,
  ) {}

  async listAdmin() {
    return { items: await this.products.listAdmin() };
  }

  async getAdmin(id: string) {
    return { product: await this.requireAdmin(id) };
  }

  async listPublic(query: ListProductsQuery) {
    const normalized = normalizePublicQuery(query);
    const hash = listCacheHash(normalized);
    const cached = await this.cache.getPublicList<{
      items: PublicProduct[];
      total: number;
      page: number;
    }>(hash);
    if (cached) return cached;
    const result =
      normalized.q && !normalized.ids?.length
        ? await this.listPublicSearch(normalized)
        : await this.products.listPublic(normalized);
    const payload = { ...result, page: normalized.page };
    await this.cache.setPublicList(hash, payload);
    return payload;
  }

  private async listPublicSearch(query: PublicProductQuery) {
    const ranked = await this.search.rankPublic(query);
    const items = await this.products.listPublicByIds(ranked.ids, query.locale);
    return { items, total: ranked.total };
  }

  async getPublic(slug: string, locale?: string) {
    const catalogLocale = locale === 'am' || locale === 'om' ? locale : 'en';
    const cached = await this.cache.getPublicProduct<{
      product: PublicProduct;
    }>(slug, catalogLocale);
    if (cached) return cached;
    const product = await this.products.findPublicBySlug(slug, catalogLocale);
    if (!product) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'That product was not found.',
      );
    }
    const payload = { product };
    await this.cache.setPublicProduct(slug, payload, catalogLocale);
    return payload;
  }

  async listPublicRelated(slug: string, locale?: string) {
    const catalogLocale = locale === 'am' || locale === 'om' ? locale : 'en';
    const cached = await this.cache.getPublicRelated<{
      items: PublicProduct[];
    }>(slug, catalogLocale);
    if (cached) return cached;
    const items = await this.products.listPublicRelated(
      slug,
      24,
      catalogLocale,
    );
    if (!items) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'That product was not found.',
      );
    }
    const payload = { items };
    await this.cache.setPublicRelated(slug, payload, catalogLocale);
    return payload;
  }

  async create(body: CreateProductBody, meta: CatalogWriteMeta) {
    const write = await this.assemble(body, null);
    const children = await this.resolveChildren(body, write);
    await this.assertPublishable(write, children, body.variants ?? []);
    await this.assertSkuFree(write.sku);

    try {
      const id = await this.products.transaction(async (tx) => {
        const row = await this.products.insert(tx, write);
        await this.products.replaceChildren(tx, row.id, children);
        await this.products.writePriceHistory(tx, {
          productId: row.id,
          priceEtb: write.priceEtb,
          compareEtb: write.compareEtb,
          costEtb: write.costEtb,
          staffUserId: meta.staffUserId,
        });
        const stockWrites = await this.syncVariants(
          tx,
          row.id,
          body.variants ?? [],
          write.sku,
          write.status === 'active',
          meta,
        );
        if ((body.variants ?? []).length === 0) {
          stockWrites.push(
            await this.inventory.apply(tx, {
              productId: row.id,
              variantId: null,
              quantity: body.stockQty ?? 0,
              reason: 'Product edit',
              note: 'Initial stock',
              meta,
            }),
          );
        }
        await this.products.recordWrite(
          tx,
          meta,
          { entity: 'product', id: row.id, action: 'created' },
          { after: snapshot(write) },
        );
        return { id: row.id, stockWrites };
      });
      this.emit({ entity: 'product', id: id.id, action: 'created' });
      for (const locked of id.stockWrites) this.inventory.emit(locked);
      return { product: await this.requireAdmin(id.id) };
    } catch (error) {
      throw uniqueProductError(error);
    }
  }

  async patch(id: string, body: PatchProductBody, meta: CatalogWriteMeta) {
    const current = await this.requireAdmin(id);
    const currentRow = await this.requireRow(id);
    const write = await this.assemble(body, current);
    const children = await this.resolveChildren(body, write, current);
    const variants =
      body.variants ??
      current.variants.map((variant) => ({
        id: variant.id,
        name: variant.name,
        sku: variant.sku,
        extraEtb: variant.extraEtb,
        stockQty: variant.stockQty,
        active: variant.active,
      }));
    await this.assertPublishable(write, children, variants);
    await this.assertSkuFree(write.sku, id);

    try {
      const stockWrites = await this.products.transaction(async (tx) => {
        await this.products.update(tx, id, write, currentRow.sku);
        if (
          body.images !== undefined ||
          body.values !== undefined ||
          body.extraSpecs !== undefined ||
          body.accessories !== undefined ||
          body.tags !== undefined ||
          body.categoryId !== undefined
        ) {
          await this.products.replaceChildren(tx, id, children);
        }
        if (
          write.priceEtb !== current.priceEtb ||
          write.compareEtb !== current.compareEtb ||
          write.costEtb !== current.costEtb
        ) {
          await this.products.writePriceHistory(tx, {
            productId: id,
            priceEtb: write.priceEtb,
            compareEtb: write.compareEtb,
            costEtb: write.costEtb,
            staffUserId: meta.staffUserId,
          });
        }
        const writes = await this.syncVariants(
          tx,
          id,
          variants,
          write.sku,
          write.status === 'active',
          meta,
        );
        if (variants.length === 0 && body.stockQty !== undefined) {
          writes.push(
            await this.inventory.apply(tx, {
              productId: id,
              variantId: null,
              quantity: body.stockQty,
              reason: 'Product edit',
              note: null,
              meta,
            }),
          );
        }
        await this.products.recordWrite(
          tx,
          meta,
          { entity: 'product', id, action: 'updated' },
          { before: snapshotRow(currentRow), after: snapshot(write) },
        );
        return writes;
      });
      this.emit({ entity: 'product', id, action: 'updated' });
      for (const locked of stockWrites) this.inventory.emit(locked);
      return { product: await this.requireAdmin(id) };
    } catch (error) {
      throw uniqueProductError(error);
    }
  }

  async duplicate(id: string, meta: CatalogWriteMeta) {
    const current = await this.requireAdmin(id);
    const sku = await this.uniqueSku(`${current.sku}-COPY`, undefined, true);
    const slug = await this.uniqueSlug(`${current.slug}-copy`, current.name);
    return this.create(
      {
        name: `${current.name} (copy)`,
        slug,
        sku,
        barcode: current.barcode || undefined,
        brandId: current.brandId,
        categoryId: current.categoryId,
        status: 'draft',
        condition: current.condition,
        featured: false,
        badge: current.badge || undefined,
        shortDescription: current.shortDescription || undefined,
        description: current.description || undefined,
        priceEtb: current.priceEtb,
        compareEtb: current.compareEtb,
        costEtb: current.costEtb,
        stockQty: 0,
        lowStockAt: current.lowStockAt,
        allowBackorder: current.allowBackorder,
        prepayOnly: current.prepayOnly,
        showViewers: current.showViewers,
        refundable: current.refundable,
        warrantyMonths: current.warrantyMonths,
        weightKg: current.weightKg,
        lengthCm: current.lengthCm,
        widthCm: current.widthCm,
        heightCm: current.heightCm,
        images: current.imageFiles.map((image) => ({
          mediaId: image.mediaId,
          alt: image.alt || undefined,
        })),
        values: current.values,
        extraSpecs: current.extraSpecs.map((spec) => ({
          label: spec.label,
          value: spec.value,
        })),
        accessories: current.accessories,
        tags: current.tags,
        variants: await Promise.all(
          current.variants.map(async (variant, index) => ({
            name: variant.name,
            sku: await this.uniqueSku(
              `${variant.sku}-COPY${index + 1}`,
              undefined,
              true,
            ),
            extraEtb: variant.extraEtb,
            stockQty: 0,
            active: variant.active,
          })),
        ),
      },
      meta,
    );
  }

  async bulk(body: BulkProductsBody, meta: CatalogWriteMeta) {
    const results: {
      id: string;
      ok: boolean;
      archived?: boolean;
      message?: string;
    }[] = [];
    for (const id of body.ids) {
      try {
        if (body.action === 'status') {
          await this.patch(id, { status: body.status }, meta);
          results.push({ id, ok: true });
        } else {
          const archived = await this.remove(id, meta);
          results.push({ id, ok: true, archived });
        }
      } catch (error) {
        results.push({
          id,
          ok: false,
          message:
            error instanceof AppError
              ? error.message
              : 'That product could not be updated.',
        });
      }
    }
    return { results };
  }

  async remove(id: string, meta: CatalogWriteMeta): Promise<boolean> {
    const current = await this.requireRow(id);
    const archive = await this.products.mustArchive(id);
    await this.products.transaction(async (tx) => {
      if (archive) {
        await this.products.archive(tx, id, meta, current);
      } else {
        await this.products.hardDelete(tx, id);
        await this.products.recordWrite(
          tx,
          meta,
          { entity: 'product', id, action: 'deleted' },
          { before: snapshotRow(current) },
        );
      }
    });
    this.emit({
      entity: 'product',
      id,
      action: archive ? 'updated' : 'deleted',
    });
    return archive;
  }

  private async assemble(
    body: CreateProductBody | PatchProductBody,
    current: ProductAdmin | null,
  ): Promise<ProductWrite> {
    const name = body.name?.trim() ?? current?.name;
    if (!name) {
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        HttpStatus.BAD_REQUEST,
        'Enter the product name.',
      );
    }
    const slug = await this.uniqueSlug(
      body.slug ?? current?.slug,
      name,
      current?.id,
    );
    const requestedSku = (body.sku ?? (current ? current.sku : '')).trim();
    const sku = requestedSku
      ? requestedSku
      : await this.uniqueSku(skuFrom(slug), current?.id, true);
    if (requestedSku) await this.assertSkuFree(requestedSku, current?.id);
    const brandId =
      body.brandId === undefined ? (current?.brandId ?? null) : body.brandId;
    const categoryId =
      body.categoryId === undefined
        ? (current?.categoryId ?? null)
        : body.categoryId;
    if (brandId) await this.brands.requireBrand(brandId);
    if (categoryId) await this.categories.requireCategory(categoryId);

    const priceEtb = body.priceEtb ?? current?.priceEtb ?? '0.00';
    const compareEtb = body.compareEtb ?? current?.compareEtb ?? '0.00';
    const costEtb =
      body.costEtb === undefined ? (current?.costEtb ?? null) : body.costEtb;
    if (
      compareMoney(toMoney(compareEtb), '0.00') !== 0 &&
      compareMoney(toMoney(compareEtb), toMoney(priceEtb)) <= 0
    ) {
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        HttpStatus.BAD_REQUEST,
        'The compare-at price must be higher than the selling price.',
      );
    }

    const status = body.status ?? current?.status ?? 'draft';
    const wasActive = current?.status === 'active';
    return {
      name,
      slug,
      sku,
      barcode: emptyToNull(
        body.barcode === undefined ? current?.barcode : body.barcode,
      ),
      brandId,
      categoryId,
      status,
      condition: body.condition ?? current?.condition ?? 'New',
      featured: body.featured ?? current?.featured ?? false,
      badge: emptyToNull(
        body.badge === undefined ? current?.badge : body.badge,
      ),
      shortDescription: emptyToNull(
        body.shortDescription === undefined
          ? current?.shortDescription
          : body.shortDescription,
      ),
      description: emptyToNull(
        body.description === undefined
          ? current?.description
          : body.description,
      ),
      priceEtb: toMoney(priceEtb),
      compareEtb: toMoney(compareEtb),
      costEtb: costEtb === null ? null : toMoney(costEtb),
      stockQty: current?.stockQty ?? 0,
      lowStockAt: body.lowStockAt ?? current?.lowStockAt ?? 3,
      allowBackorder: body.allowBackorder ?? current?.allowBackorder ?? false,
      prepayOnly: body.prepayOnly ?? current?.prepayOnly ?? false,
      showViewers: body.showViewers ?? current?.showViewers ?? false,
      refundable: body.refundable ?? current?.refundable ?? false,
      warrantyMonths: body.warrantyMonths ?? current?.warrantyMonths ?? 0,
      weightKg:
        body.weightKg === undefined
          ? (current?.weightKg ?? null)
          : body.weightKg,
      lengthCm:
        body.lengthCm === undefined
          ? (current?.lengthCm ?? null)
          : body.lengthCm,
      widthCm:
        body.widthCm === undefined ? (current?.widthCm ?? null) : body.widthCm,
      heightCm:
        body.heightCm === undefined
          ? (current?.heightCm ?? null)
          : body.heightCm,
      publishedAt:
        status === 'active'
          ? wasActive
            ? ((await this.requireRow(current!.id)).publishedAt ?? new Date())
            : new Date()
          : ((current && (await this.requireRow(current.id)).publishedAt) ??
            null),
    };
  }

  private async resolveChildren(
    body: CreateProductBody | PatchProductBody,
    write: ProductWrite,
    current?: ProductAdmin,
  ): Promise<ChildrenWrite> {
    const imagesInput =
      body.images ??
      current?.imageFiles.map((image) => ({
        mediaId: image.mediaId,
        alt: image.alt || undefined,
      })) ??
      [];
    const images = [];
    for (const image of imagesInput) {
      const media = await this.media.requirePublicImage(image.mediaId);
      images.push({
        mediaId: media.id,
        url: media.url,
        alt: image.alt?.trim() || null,
      });
    }

    const attributes = await this.attributes.listAdmin();
    const byId = new Map(
      attributes.map((attribute) => [attribute.id, attribute]),
    );
    const category = write.categoryId
      ? (await this.categories.listAdmin()).items.find(
          (item) => item.id === write.categoryId,
        )
      : null;
    const allowed = category ? new Set(category.attributeIds) : null;
    const source = body.values ?? current?.values ?? {};
    const values: { attributeId: string; value: string }[] = [];
    for (const [attributeId, raw] of Object.entries(source)) {
      const value = raw.trim();
      if (!value) continue;
      if (allowed && !allowed.has(attributeId)) continue;
      const attribute = byId.get(attributeId);
      if (!attribute) {
        throw new AppError(
          ErrorCode.ATTRIBUTE_VALUE_INVALID,
          HttpStatus.BAD_REQUEST,
          'One of the specifications is not a known attribute.',
        );
      }
      this.assertAttributeValue(attribute, value);
      values.push({ attributeId, value });
    }

    return {
      images,
      values,
      extraSpecs: body.extraSpecs ?? current?.extraSpecs ?? [],
      accessories: uniqueStrings(
        body.accessories ?? current?.accessories ?? [],
      ),
      tags: uniqueStrings(body.tags ?? current?.tags ?? []),
    };
  }

  private async assertPublishable(
    write: ProductWrite,
    children: ChildrenWrite,
    variants: {
      name: string;
      sku?: string;
      extraEtb?: string;
      active?: boolean;
    }[],
  ) {
    if (write.status !== 'active') return;
    const missing: string[] = [];
    if (!write.name) missing.push('name');
    if (!write.sku) missing.push('SKU');
    if (!write.brandId) missing.push('brand');
    if (!write.categoryId) missing.push('category');
    if (children.images.length === 0) missing.push('image');
    if (write.priceEtb === '0.00') missing.push('price');

    const attributes = await this.attributes.listAdmin();
    const category = write.categoryId
      ? (await this.categories.listAdmin()).items.find(
          (item) => item.id === write.categoryId,
        )
      : null;
    const filled = new Set(children.values.map((entry) => entry.attributeId));
    for (const attribute of attributes) {
      if (!category?.attributeIds.includes(attribute.id)) continue;
      const required =
        category?.requiredOverrides?.[attribute.id] ?? attribute.required;
      if (required && !filled.has(attribute.id)) {
        missing.push(attribute.name);
      }
    }
    if (missing.length > 0) {
      throw new AppError(
        ErrorCode.PRODUCT_NOT_PUBLISHABLE,
        HttpStatus.BAD_REQUEST,
        `This product still needs: ${missing.join(', ')}.`,
        { missing },
      );
    }

    for (const variant of variants) {
      if (variant.active === false) continue;
      const extra = toMoney(variant.extraEtb ?? '0');
      if (
        addMoney(write.priceEtb, extra).startsWith('-') ||
        addMoney(write.priceEtb, extra) === '0.00'
      ) {
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          HttpStatus.BAD_REQUEST,
          'Each variant price must stay above 0.',
        );
      }
    }
  }

  private assertAttributeValue(attribute: AttributeAdmin, value: string) {
    if (attribute.type === 'number' && !/^-?\d+(\.\d+)?$/.test(value)) {
      throw invalidAttribute(attribute.name, 'must be a number');
    }
    if (attribute.type === 'boolean' && value !== 'Yes' && value !== 'No') {
      throw invalidAttribute(attribute.name, 'must be Yes or No');
    }
    if (attribute.type === 'select' && !attribute.options.includes(value)) {
      throw invalidAttribute(attribute.name, 'must be one of the options');
    }
  }

  private async syncVariants(
    tx: Transaction,
    productId: string,
    variants: {
      id?: string;
      name: string;
      sku?: string;
      extraEtb?: string;
      stockQty?: number;
      active?: boolean;
    }[],
    productSku: string,
    requireSku: boolean,
    meta: CatalogWriteMeta,
  ): Promise<LockedStock[]> {
    const existing = await this.products.listVariants(tx, productId);
    const keep = new Set<string>();
    const writes: LockedStock[] = [];
    const seenSku = new Set<string>([productSku.toLowerCase()]);

    for (const [index, variant] of variants.entries()) {
      const requestedSku = (variant.sku ?? '').trim();
      const sku = requestedSku
        ? requestedSku
        : await this.uniqueSku(
            `${productSku}-${index + 1}`,
            variant.id,
            true,
            tx,
          );
      if (requestedSku) await this.assertSkuFree(requestedSku, variant.id, tx);
      if (requireSku && !sku) {
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          HttpStatus.BAD_REQUEST,
          'Enter a SKU for each variant.',
        );
      }
      if (seenSku.has(sku.toLowerCase())) {
        throw new AppError(
          ErrorCode.SKU_IN_USE,
          HttpStatus.CONFLICT,
          'This SKU is already used.',
        );
      }
      seenSku.add(sku.toLowerCase());
      await this.assertSkuFree(sku, variant.id, tx);

      const current = variant.id
        ? existing.find((row) => row.id === variant.id)
        : undefined;
      let variantId = current?.id;
      if (current) {
        await this.products.updateVariant(
          tx,
          current.id,
          {
            name: variant.name,
            sku,
            extraEtb: toMoney(variant.extraEtb ?? current.extraEtb),
            isActive: variant.active ?? current.isActive,
            sortOrder: index,
          },
          current.sku,
        );
      } else {
        const created = await this.products.insertVariant(tx, {
          productId,
          name: variant.name,
          sku,
          extraEtb: toMoney(variant.extraEtb ?? '0'),
          isActive: variant.active ?? true,
          sortOrder: index,
        });
        variantId = created.id;
      }
      keep.add(variantId!);
      writes.push(
        await this.inventory.apply(tx, {
          productId,
          variantId: variantId!,
          quantity: variant.stockQty ?? current?.stockQty ?? 0,
          reason: 'Product edit',
          note: current ? null : 'Initial stock',
          meta,
        }),
      );
    }

    for (const variant of existing) {
      if (keep.has(variant.id)) continue;
      if (await this.products.variantIsReferenced(tx, variant.id)) {
        await this.products.updateVariant(
          tx,
          variant.id,
          {
            name: variant.name,
            sku: variant.sku,
            extraEtb: variant.extraEtb,
            isActive: false,
            sortOrder: variant.sortOrder,
          },
          variant.sku,
        );
        continue;
      }
      await this.products.deleteVariant(tx, variant.id, variant.sku);
    }

    if (variants.length > 0) {
      const product = await this.products.findById(productId, tx);
      if (product && product.stockQty > 0) {
        writes.push(
          await this.inventory.apply(tx, {
            productId,
            variantId: null,
            quantity: 0,
            reason: 'Product edit',
            note: 'Stock moved to variants',
            meta,
          }),
        );
      }
    }

    return writes;
  }

  private async requireAdmin(id: string) {
    const product = await this.products.findAdmin(id);
    if (!product) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'That product was not found.',
      );
    }
    return product;
  }

  private async requireRow(id: string): Promise<ProductRow> {
    const row = await this.products.findById(id);
    if (!row) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'That product was not found.',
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
        'Enter a product name that can be used in a link.',
      );
    }
    if (!(await this.products.findBySlug(slug, exceptId))) return slug;
    if (raw) {
      throw new AppError(
        ErrorCode.SLUG_IN_USE,
        HttpStatus.CONFLICT,
        'Another product uses this link name.',
      );
    }
    for (let n = 2; n < 50; n++) {
      const next = `${slug}-${n}`;
      if (!(await this.products.findBySlug(next, exceptId))) return next;
    }
    throw new AppError(
      ErrorCode.SLUG_IN_USE,
      HttpStatus.CONFLICT,
      'Another product uses this link name.',
    );
  }

  private async uniqueSku(
    base: string,
    exceptOwnerId?: string,
    auto = false,
    db?: Transaction,
  ) {
    const sku = base.trim();
    if (!sku) {
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        HttpStatus.BAD_REQUEST,
        'Enter a SKU.',
      );
    }
    if (!(await this.products.findSku(sku, exceptOwnerId, db))) return sku;
    if (!auto) {
      throw new AppError(
        ErrorCode.SKU_IN_USE,
        HttpStatus.CONFLICT,
        'Another product uses this SKU.',
      );
    }
    for (let n = 2; n < 80; n++) {
      const next = `${sku}-${n}`;
      if (!(await this.products.findSku(next, exceptOwnerId, db))) return next;
    }
    throw new AppError(
      ErrorCode.SKU_IN_USE,
      HttpStatus.CONFLICT,
      'Another product uses this SKU.',
    );
  }

  private async assertSkuFree(
    sku: string,
    exceptOwnerId?: string,
    db?: Transaction,
  ) {
    if (await this.products.findSku(sku, exceptOwnerId, db)) {
      throw new AppError(
        ErrorCode.SKU_IN_USE,
        HttpStatus.CONFLICT,
        'Another product uses this SKU.',
      );
    }
  }

  private emit(event: CatalogChangedEvent) {
    this.events.emit(CATALOG_CHANGED, event);
  }
}

function skuFrom(slug: string) {
  return slug.replace(/-/g, '').slice(0, 16).toUpperCase() || 'SKU';
}

function emptyToNull(value: string | undefined): string | null {
  if (value === undefined) return null;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

function uniqueStrings(values: string[]) {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const trimmed = value.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}

function snapshot(write: ProductWrite) {
  return {
    name: write.name,
    slug: write.slug,
    sku: write.sku,
    status: write.status,
    priceEtb: write.priceEtb,
    compareEtb: write.compareEtb,
    costEtb: write.costEtb,
  };
}

function snapshotRow(row: ProductRow) {
  return {
    name: row.name,
    slug: row.slug,
    sku: row.sku,
    status: row.status,
    priceEtb: row.priceEtb,
    compareEtb: row.compareEtb,
    costEtb: row.costEtb,
  };
}

function invalidAttribute(name: string, rule: string) {
  return new AppError(
    ErrorCode.ATTRIBUTE_VALUE_INVALID,
    HttpStatus.BAD_REQUEST,
    `${name} ${rule}.`,
  );
}

function uniqueProductError(error: unknown): never {
  if (isUniqueViolation(error)) {
    throw new AppError(
      ErrorCode.SKU_IN_USE,
      HttpStatus.CONFLICT,
      'Another product uses this SKU or link name.',
    );
  }
  throw error;
}

function normalizePublicQuery(query: ListProductsQuery): PublicProductQuery {
  return {
    q: query.q,
    category: query.category,
    brands: query.brand,
    minPrice: query.minPrice,
    maxPrice: query.maxPrice,
    inStock: query.inStock,
    featured: query.featured,
    onSale: query.onSale,
    condition: query.condition,
    ids: query.ids,
    attributes: parseAttributeFilters(query.attributes),
    locale: query.locale ?? 'en',
    sort: query.sort ?? (query.q ? 'relevance' : 'popular'),
    page: query.page ?? 1,
    limit: query.limit ?? 100,
  };
}

function parseAttributeFilters(raw: string[] | undefined) {
  if (!raw?.length) return undefined;
  const grouped = new Map<string, string[]>();
  for (const item of raw) {
    const split = item.indexOf(':');
    if (split <= 0) continue;
    const slug = item.slice(0, split).trim();
    const value = item.slice(split + 1).trim();
    if (!slug || !value) continue;
    const list = grouped.get(slug) ?? [];
    if (!list.includes(value)) list.push(value);
    grouped.set(slug, list);
  }
  const filters = [...grouped.entries()].map(([slug, values]) => ({
    slug,
    values,
  }));
  return filters.length ? filters : undefined;
}

function listCacheHash(query: PublicProductQuery) {
  return createHash('sha256')
    .update(JSON.stringify(query))
    .digest('hex')
    .slice(0, 32);
}
