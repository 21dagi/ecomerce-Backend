import { Inject, Injectable } from '@nestjs/common';
import { and, asc, count, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import {
  categories,
  categoryAttributes,
  dailyCategorySalesRollups,
  mediaFiles,
  products,
  storeSettings,
} from '../../database/schema/index.js';
import { DEFAULT_RESERVATION_MINUTES } from '../payments/payment-session.js';
import { recordCatalogWrite, type CatalogWriteMeta } from './catalog-write.js';

export type CategoryRow = typeof categories.$inferSelect;

export type CategoryAdmin = CategoryRow & {
  productCount: number;
  attributeIds: string[];
  requiredOverrides: Record<string, boolean | null>;
};

@Injectable()
export class CategoriesRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async listAdmin(): Promise<CategoryAdmin[]> {
    const rows = await this.db
      .select()
      .from(categories)
      .orderBy(categories.name);
    const counts = await this.productCounts();
    const attributes = await this.attributeMap();
    return rows.map((row) => ({
      ...row,
      productCount: counts.get(row.id) ?? 0,
      attributeIds: attributes.get(row.id)?.attributeIds ?? [],
      requiredOverrides: attributes.get(row.id)?.requiredOverrides ?? {},
    }));
  }

  async storePaymentMinutes(): Promise<number> {
    const [row] = await this.db
      .select({ minutes: storeSettings.reservationMinutes })
      .from(storeSettings)
      .limit(1);
    return row?.minutes ?? DEFAULT_RESERVATION_MINUTES;
  }

  async listPublic() {
    return this.db
      .select({
        id: categories.id,
        name: categories.name,
        nameAm: categories.nameAm,
        nameOm: categories.nameOm,
        shortLabel: categories.shortLabel,
        slug: categories.slug,
        parentId: categories.parentId,
        description: categories.description,
        featuredTitle: categories.featuredTitle,
        featuredHref: categories.featuredHref,
        featuredImage: mediaFiles.url,
        sortOrder: categories.sortOrder,
      })
      .from(categories)
      .leftJoin(
        mediaFiles,
        eq(categories.featuredImageMediaId, mediaFiles.id),
      )
      .where(eq(categories.status, 'active'))
      .orderBy(asc(categories.sortOrder), categories.name);
  }

  async featuredImageMap(categoryIds?: string[]) {
    const rows = await this.db
      .select({
        id: categories.id,
        featuredImageMediaId: categories.featuredImageMediaId,
        featuredImage: mediaFiles.url,
      })
      .from(categories)
      .leftJoin(
        mediaFiles,
        eq(categories.featuredImageMediaId, mediaFiles.id),
      )
      .where(categoryIds ? inArray(categories.id, categoryIds) : undefined);
    return new Map(
      rows.map((row) => [
        row.id,
        {
          featuredImageMediaId: row.featuredImageMediaId,
          featuredImage: row.featuredImage ?? '',
        },
      ]),
    );
  }

  async findById(id: string) {
    const [row] = await this.db
      .select()
      .from(categories)
      .where(eq(categories.id, id))
      .limit(1);
    return row ?? null;
  }

  async findAdmin(id: string): Promise<CategoryAdmin | null> {
    const row = await this.findById(id);
    if (!row) return null;
    const attributes = await this.attributeMap([id]);
    return {
      ...row,
      productCount: await this.countProducts(id),
      attributeIds: attributes.get(id)?.attributeIds ?? [],
      requiredOverrides: attributes.get(id)?.requiredOverrides ?? {},
    };
  }

  async findBySlug(slug: string, exceptId?: string) {
    const [row] = await this.db
      .select({ id: categories.id })
      .from(categories)
      .where(
        exceptId
          ? and(eq(categories.slug, slug), ne(categories.id, exceptId))
          : eq(categories.slug, slug),
      )
      .limit(1);
    return row ?? null;
  }

  async findSiblingByName(
    name: string,
    parentId: string | null,
    exceptId?: string,
  ) {
    const parentMatch =
      parentId === null
        ? isNull(categories.parentId)
        : eq(categories.parentId, parentId);
    const [row] = await this.db
      .select({ id: categories.id })
      .from(categories)
      .where(
        and(
          parentMatch,
          sql`lower(${categories.name}) = ${name.toLowerCase()}`,
          exceptId ? ne(categories.id, exceptId) : undefined,
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async hasChildren(id: string) {
    const [row] = await this.db
      .select({ id: categories.id })
      .from(categories)
      .where(eq(categories.parentId, id))
      .limit(1);
    return Boolean(row);
  }

  async hasSalesHistory(id: string) {
    const [row] = await this.db
      .select({ categoryId: dailyCategorySalesRollups.categoryId })
      .from(dailyCategorySalesRollups)
      .where(eq(dailyCategorySalesRollups.categoryId, id))
      .limit(1);
    return Boolean(row);
  }

  async nextSortOrder() {
    const [row] = await this.db
      .select({ value: sql<number>`coalesce(max(${categories.sortOrder}), 0)` })
      .from(categories);
    return Number(row?.value ?? 0) + 1;
  }

  async countProducts(categoryId: string) {
    const [row] = await this.db
      .select({ value: count() })
      .from(products)
      .where(eq(products.categoryId, categoryId));
    return Number(row?.value ?? 0);
  }

  create(
    values: typeof categories.$inferInsert,
    attributeIds: string[],
    meta: CatalogWriteMeta,
    requiredOverrides: Record<string, boolean | null> = {},
  ): Promise<CategoryAdmin> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx.insert(categories).values(values).returning();
      await replaceAttributes(tx, row!.id, attributeIds, requiredOverrides);
      await recordCatalogWrite(
        tx,
        meta,
        { entity: 'category', id: row!.id, action: 'created' },
        { after: categorySnapshot(row!, attributeIds) },
      );
      return {
        ...row!,
        productCount: 0,
        attributeIds,
        requiredOverrides,
      };
    });
  }

  update(
    id: string,
    values: Partial<typeof categories.$inferInsert>,
    attributeIds: string[] | undefined,
    meta: CatalogWriteMeta,
    before: CategoryAdmin,
    requiredOverrides?: Record<string, boolean | null>,
  ): Promise<CategoryAdmin> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(categories)
        .set({ ...values, updatedAt: new Date() })
        .where(eq(categories.id, id))
        .returning();
      const nextAttributes = attributeIds ?? before.attributeIds;
      const nextOverrides = requiredOverrides ?? before.requiredOverrides;
      if (attributeIds || requiredOverrides) {
        await replaceAttributes(tx, id, nextAttributes, nextOverrides);
      }
      await recordCatalogWrite(
        tx,
        meta,
        { entity: 'category', id, action: 'updated' },
        {
          before: categorySnapshot(before, before.attributeIds),
          after: categorySnapshot(row!, nextAttributes),
        },
      );
      return {
        ...row!,
        productCount: before.productCount,
        attributeIds: nextAttributes,
        requiredOverrides: nextOverrides,
      };
    });
  }

  delete(
    id: string,
    replacementId: string | null,
    meta: CatalogWriteMeta,
    before: CategoryAdmin,
  ): Promise<void> {
    return this.db.transaction(async (tx) => {
      const now = new Date();
      await tx
        .update(products)
        .set({ categoryId: replacementId, updatedAt: now })
        .where(eq(products.categoryId, id));
      await tx
        .update(categories)
        .set({ parentId: null, updatedAt: now })
        .where(eq(categories.parentId, id));
      await tx.delete(categories).where(eq(categories.id, id));
      await recordCatalogWrite(
        tx,
        meta,
        { entity: 'category', id, action: 'deleted' },
        {
          before: categorySnapshot(before, before.attributeIds),
          after: { replacementId },
        },
      );
    });
  }

  private async productCounts() {
    const rows = await this.db
      .select({
        categoryId: products.categoryId,
        value: count(),
      })
      .from(products)
      .groupBy(products.categoryId);
    const map = new Map<string, number>();
    for (const row of rows) {
      if (row.categoryId) map.set(row.categoryId, Number(row.value));
    }
    return map;
  }

  private async attributeMap(categoryIds?: string[]) {
    const rows = categoryIds
      ? await this.db
          .select()
          .from(categoryAttributes)
          .where(inArray(categoryAttributes.categoryId, categoryIds))
          .orderBy(categoryAttributes.sortOrder)
      : await this.db
          .select()
          .from(categoryAttributes)
          .orderBy(categoryAttributes.sortOrder);
    const map = new Map<
      string,
      { attributeIds: string[]; requiredOverrides: Record<string, boolean | null> }
    >();
    for (const row of rows) {
      const current = map.get(row.categoryId) ?? {
        attributeIds: [],
        requiredOverrides: {},
      };
      current.attributeIds.push(row.attributeId);
      current.requiredOverrides[row.attributeId] = row.requiredOverride;
      map.set(row.categoryId, current);
    }
    return map;
  }
}

async function replaceAttributes(
  tx: Parameters<Parameters<Database['transaction']>[0]>[0],
  categoryId: string,
  attributeIds: string[],
  requiredOverrides: Record<string, boolean | null> = {},
) {
  await tx
    .delete(categoryAttributes)
    .where(eq(categoryAttributes.categoryId, categoryId));
  if (attributeIds.length === 0) return;
  await tx.insert(categoryAttributes).values(
    attributeIds.map((attributeId, index) => ({
      categoryId,
      attributeId,
      sortOrder: index,
      requiredOverride: requiredOverrides[attributeId] ?? null,
    })),
  );
}

function categorySnapshot(
  row: CategoryRow,
  attributeIds: string[],
): Record<string, unknown> {
  return {
    name: row.name,
    slug: row.slug,
    parentId: row.parentId,
    status: row.status,
    paymentMinutes: row.paymentMinutes,
    attributeIds,
  };
}
