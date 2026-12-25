import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import {
  brands,
  categoryNavItems,
  mediaFiles,
} from '../../database/schema/index.js';
import { recordCatalogWrite, type CatalogWriteMeta } from './catalog-write.js';

export type CategoryNavRow = typeof categoryNavItems.$inferSelect;

export type CategoryNavAdmin = CategoryNavRow & {
  imageUrl: string;
  brandName: string | null;
  brandSlug: string | null;
  brandLogo: string | null;
};

@Injectable()
export class CategoryNavRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async listByCategory(categoryId: string): Promise<CategoryNavAdmin[]> {
    const rows = await this.db
      .select({
        item: categoryNavItems,
        imageUrl: mediaFiles.url,
        brandName: brands.name,
        brandSlug: brands.slug,
        brandLogo: brands.logoUrl,
      })
      .from(categoryNavItems)
      .leftJoin(mediaFiles, eq(categoryNavItems.imageMediaId, mediaFiles.id))
      .leftJoin(brands, eq(categoryNavItems.brandId, brands.id))
      .where(eq(categoryNavItems.categoryId, categoryId))
      .orderBy(asc(categoryNavItems.sortOrder), categoryNavItems.label);
    return rows.map((row) => ({
      ...row.item,
      imageUrl: row.imageUrl ?? '',
      brandName: row.brandName,
      brandSlug: row.brandSlug,
      brandLogo: row.brandLogo,
    }));
  }

  async listPublic(): Promise<CategoryNavAdmin[]> {
    const rows = await this.db
      .select({
        item: categoryNavItems,
        imageUrl: mediaFiles.url,
        brandName: brands.name,
        brandSlug: brands.slug,
        brandLogo: brands.logoUrl,
      })
      .from(categoryNavItems)
      .leftJoin(mediaFiles, eq(categoryNavItems.imageMediaId, mediaFiles.id))
      .leftJoin(brands, eq(categoryNavItems.brandId, brands.id))
      .where(eq(categoryNavItems.isActive, true))
      .orderBy(asc(categoryNavItems.sortOrder), categoryNavItems.label);
    return rows.map((row) => ({
      ...row.item,
      imageUrl: row.imageUrl ?? '',
      brandName: row.brandName,
      brandSlug: row.brandSlug,
      brandLogo: row.brandLogo,
    }));
  }

  async findById(id: string): Promise<CategoryNavAdmin | null> {
    const [row] = await this.db
      .select({
        item: categoryNavItems,
        imageUrl: mediaFiles.url,
        brandName: brands.name,
        brandSlug: brands.slug,
        brandLogo: brands.logoUrl,
      })
      .from(categoryNavItems)
      .leftJoin(mediaFiles, eq(categoryNavItems.imageMediaId, mediaFiles.id))
      .leftJoin(brands, eq(categoryNavItems.brandId, brands.id))
      .where(eq(categoryNavItems.id, id))
      .limit(1);
    if (!row) return null;
    return {
      ...row.item,
      imageUrl: row.imageUrl ?? '',
      brandName: row.brandName,
      brandSlug: row.brandSlug,
      brandLogo: row.brandLogo,
    };
  }

  async nextSortOrder(categoryId: string) {
    const rows = await this.db
      .select({ sortOrder: categoryNavItems.sortOrder })
      .from(categoryNavItems)
      .where(eq(categoryNavItems.categoryId, categoryId));
    return rows.reduce((max, row) => Math.max(max, row.sortOrder), 0) + 1;
  }

  create(
    values: typeof categoryNavItems.$inferInsert,
    meta: CatalogWriteMeta,
  ): Promise<CategoryNavRow> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx.insert(categoryNavItems).values(values).returning();
      await recordCatalogWrite(
        tx,
        meta,
        { entity: 'category', id: values.categoryId, action: 'updated' },
        { after: { navItemId: row!.id, kind: row!.kind, label: row!.label } },
      );
      return row!;
    });
  }

  update(
    id: string,
    values: Partial<typeof categoryNavItems.$inferInsert>,
    meta: CatalogWriteMeta,
    before: CategoryNavRow,
  ): Promise<CategoryNavRow> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(categoryNavItems)
        .set({ ...values, updatedAt: new Date() })
        .where(eq(categoryNavItems.id, id))
        .returning();
      await recordCatalogWrite(
        tx,
        meta,
        { entity: 'category', id: before.categoryId, action: 'updated' },
        {
          before: { navItemId: id, kind: before.kind, label: before.label },
          after: { navItemId: id, kind: row!.kind, label: row!.label },
        },
      );
      return row!;
    });
  }

  delete(id: string, meta: CatalogWriteMeta, before: CategoryNavRow) {
    return this.db.transaction(async (tx) => {
      await tx
        .delete(categoryNavItems)
        .where(and(eq(categoryNavItems.id, id)));
      await recordCatalogWrite(
        tx,
        meta,
        { entity: 'category', id: before.categoryId, action: 'updated' },
        { before: { navItemId: id, kind: before.kind, label: before.label } },
      );
    });
  }
}
