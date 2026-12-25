import { Inject, Injectable } from '@nestjs/common';
import { and, asc, count, eq, inArray, ne, sql } from 'drizzle-orm';
import type { Database, Transaction } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import {
  attributeOptions,
  attributes,
  categories,
  categoryAttributes,
  productAttributeValues,
} from '../../database/schema/index.js';
import { recordCatalogWrite, type CatalogWriteMeta } from './catalog-write.js';

export type AttributeRow = typeof attributes.$inferSelect;

export type AttributeAdmin = {
  id: string;
  name: string;
  slug: string;
  type: AttributeRow['type'];
  unit: string;
  options: string[];
  required: boolean;
  filterable: boolean;
  categoryIds: string[];
  productCount: number;
};

@Injectable()
export class AttributesRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async listAdmin(): Promise<AttributeAdmin[]> {
    const rows = await this.db
      .select()
      .from(attributes)
      .orderBy(attributes.name);
    return this.hydrate(rows);
  }

  async findAdmin(id: string): Promise<AttributeAdmin | null> {
    const [row] = await this.db
      .select()
      .from(attributes)
      .where(eq(attributes.id, id))
      .limit(1);
    if (!row) return null;
    const [admin] = await this.hydrate([row]);
    return admin ?? null;
  }

  async findById(id: string) {
    const [row] = await this.db
      .select()
      .from(attributes)
      .where(eq(attributes.id, id))
      .limit(1);
    return row ?? null;
  }

  async findBySlug(slug: string, exceptId?: string) {
    const [row] = await this.db
      .select({ id: attributes.id })
      .from(attributes)
      .where(
        exceptId
          ? and(eq(attributes.slug, slug), ne(attributes.id, exceptId))
          : eq(attributes.slug, slug),
      )
      .limit(1);
    return row ?? null;
  }

  async findByName(name: string, exceptId?: string) {
    const [row] = await this.db
      .select({ id: attributes.id })
      .from(attributes)
      .where(
        exceptId
          ? and(
              sql`lower(${attributes.name}) = ${name.toLowerCase()}`,
              ne(attributes.id, exceptId),
            )
          : sql`lower(${attributes.name}) = ${name.toLowerCase()}`,
      )
      .limit(1);
    return row ?? null;
  }

  async existingIds(ids: string[]) {
    if (ids.length === 0) return new Set<string>();
    const rows = await this.db
      .select({ id: attributes.id })
      .from(attributes)
      .where(inArray(attributes.id, ids));
    return new Set(rows.map((row) => row.id));
  }

  async existingCategoryIds(ids: string[]) {
    if (ids.length === 0) return new Set<string>();
    const rows = await this.db
      .select({ id: categories.id })
      .from(categories)
      .where(inArray(categories.id, ids));
    return new Set(rows.map((row) => row.id));
  }

  async valuesFor(attributeId: string) {
    return this.db
      .select({ value: productAttributeValues.value })
      .from(productAttributeValues)
      .where(eq(productAttributeValues.attributeId, attributeId));
  }

  create(
    values: typeof attributes.$inferInsert,
    options: string[],
    categoryIds: string[],
    meta: CatalogWriteMeta,
  ): Promise<AttributeAdmin> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx.insert(attributes).values(values).returning();
      await replaceOptions(tx, row!.id, options);
      await syncCategories(tx, row!.id, categoryIds);
      await recordCatalogWrite(
        tx,
        meta,
        { entity: 'attribute', id: row!.id, action: 'created' },
        { after: attributeSnapshot(row!, options, categoryIds) },
      );
      return {
        id: row!.id,
        name: row!.name,
        slug: row!.slug,
        type: row!.type,
        unit: row!.unit ?? '',
        options,
        required: row!.required,
        filterable: row!.filterable,
        categoryIds,
        productCount: 0,
      };
    });
  }

  update(
    id: string,
    values: Partial<typeof attributes.$inferInsert>,
    options: string[] | undefined,
    categoryIds: string[] | undefined,
    meta: CatalogWriteMeta,
    before: AttributeAdmin,
  ): Promise<AttributeAdmin> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(attributes)
        .set({ ...values, updatedAt: new Date() })
        .where(eq(attributes.id, id))
        .returning();
      const nextOptions = options ?? before.options;
      const nextCategories = categoryIds ?? before.categoryIds;
      if (options) await replaceOptions(tx, id, options);
      if (categoryIds) await syncCategories(tx, id, categoryIds);
      await recordCatalogWrite(
        tx,
        meta,
        { entity: 'attribute', id, action: 'updated' },
        {
          before: attributeSnapshot(before, before.options, before.categoryIds),
          after: attributeSnapshot(row!, nextOptions, nextCategories),
        },
      );
      return {
        id: row!.id,
        name: row!.name,
        slug: row!.slug,
        type: row!.type,
        unit: row!.unit ?? '',
        options: nextOptions,
        required: row!.required,
        filterable: row!.filterable,
        categoryIds: nextCategories,
        productCount: before.productCount,
      };
    });
  }

  delete(
    id: string,
    meta: CatalogWriteMeta,
    before: AttributeAdmin,
  ): Promise<void> {
    return this.db.transaction(async (tx) => {
      await tx
        .delete(productAttributeValues)
        .where(eq(productAttributeValues.attributeId, id));
      await tx.delete(attributes).where(eq(attributes.id, id));
      await recordCatalogWrite(
        tx,
        meta,
        { entity: 'attribute', id, action: 'deleted' },
        {
          before: attributeSnapshot(before, before.options, before.categoryIds),
        },
      );
    });
  }

  private async hydrate(rows: AttributeRow[]): Promise<AttributeAdmin[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.id);
    const [options, bindings, counts] = await Promise.all([
      this.db
        .select()
        .from(attributeOptions)
        .where(inArray(attributeOptions.attributeId, ids))
        .orderBy(asc(attributeOptions.sortOrder)),
      this.db
        .select()
        .from(categoryAttributes)
        .where(inArray(categoryAttributes.attributeId, ids))
        .orderBy(asc(categoryAttributes.sortOrder)),
      this.db
        .select({
          attributeId: productAttributeValues.attributeId,
          value: count(),
        })
        .from(productAttributeValues)
        .where(inArray(productAttributeValues.attributeId, ids))
        .groupBy(productAttributeValues.attributeId),
    ]);

    const optionsById = new Map<string, string[]>();
    for (const option of options) {
      const list = optionsById.get(option.attributeId) ?? [];
      list.push(option.value);
      optionsById.set(option.attributeId, list);
    }
    const categoriesById = new Map<string, string[]>();
    for (const binding of bindings) {
      const list = categoriesById.get(binding.attributeId) ?? [];
      list.push(binding.categoryId);
      categoriesById.set(binding.attributeId, list);
    }
    const countById = new Map(
      counts.map((row) => [row.attributeId, Number(row.value)]),
    );

    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      slug: row.slug,
      type: row.type,
      unit: row.unit ?? '',
      options: optionsById.get(row.id) ?? [],
      required: row.required,
      filterable: row.filterable,
      categoryIds: categoriesById.get(row.id) ?? [],
      productCount: countById.get(row.id) ?? 0,
    }));
  }
}

async function replaceOptions(
  tx: Transaction,
  attributeId: string,
  options: string[],
) {
  const existing = await tx
    .select()
    .from(attributeOptions)
    .where(eq(attributeOptions.attributeId, attributeId));
  const wanted = new Set(options);
  for (const row of existing) {
    if (!wanted.has(row.value)) {
      await tx.delete(attributeOptions).where(eq(attributeOptions.id, row.id));
    }
  }
  const byValue = new Map(existing.map((row) => [row.value, row]));
  for (const [index, value] of options.entries()) {
    const current = byValue.get(value);
    if (current) {
      if (current.sortOrder !== index) {
        await tx
          .update(attributeOptions)
          .set({ sortOrder: index })
          .where(eq(attributeOptions.id, current.id));
      }
      continue;
    }
    await tx.insert(attributeOptions).values({
      attributeId,
      value,
      sortOrder: index,
    });
  }
}

async function syncCategories(
  tx: Transaction,
  attributeId: string,
  categoryIds: string[],
) {
  const existing = await tx
    .select()
    .from(categoryAttributes)
    .where(eq(categoryAttributes.attributeId, attributeId));
  const wanted = new Set(categoryIds);
  for (const row of existing) {
    if (!wanted.has(row.categoryId)) {
      await tx
        .delete(categoryAttributes)
        .where(
          and(
            eq(categoryAttributes.attributeId, attributeId),
            eq(categoryAttributes.categoryId, row.categoryId),
          ),
        );
    }
  }
  const already = new Set(existing.map((row) => row.categoryId));
  for (const categoryId of categoryIds) {
    if (already.has(categoryId)) continue;
    const [last] = await tx
      .select({ sortOrder: categoryAttributes.sortOrder })
      .from(categoryAttributes)
      .where(eq(categoryAttributes.categoryId, categoryId))
      .orderBy(sql`${categoryAttributes.sortOrder} desc`)
      .limit(1);
    const maxOrder = last?.sortOrder ?? -1;
    await tx.insert(categoryAttributes).values({
      categoryId,
      attributeId,
      sortOrder: maxOrder + 1,
    });
  }
}

function attributeSnapshot(
  row: Pick<AttributeRow, 'name' | 'slug' | 'type' | 'required' | 'filterable'>,
  options: string[],
  categoryIds: string[],
): Record<string, unknown> {
  return {
    name: row.name,
    slug: row.slug,
    type: row.type,
    required: row.required,
    filterable: row.filterable,
    options,
    categoryIds,
  };
}
