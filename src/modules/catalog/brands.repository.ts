import { Inject, Injectable } from '@nestjs/common';
import { and, count, eq, ne, sql } from 'drizzle-orm';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import { brands, products } from '../../database/schema/index.js';
import { recordCatalogWrite, type CatalogWriteMeta } from './catalog-write.js';

export type BrandRow = typeof brands.$inferSelect;

@Injectable()
export class BrandsRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async listAdmin() {
    const rows = await this.db
      .select({
        brand: brands,
        productCount: count(products.id),
      })
      .from(brands)
      .leftJoin(products, eq(products.brandId, brands.id))
      .groupBy(brands.id)
      .orderBy(brands.name);
    return rows.map((row) => ({
      ...row.brand,
      productCount: Number(row.productCount),
    }));
  }

  async listPublic() {
    return this.db
      .select({
        id: brands.id,
        name: brands.name,
        nameAm: brands.nameAm,
        nameOm: brands.nameOm,
        slug: brands.slug,
        logoUrl: brands.logoUrl,
        featured: brands.featured,
      })
      .from(brands)
      .where(eq(brands.status, 'active'))
      .orderBy(brands.name);
  }

  async findById(id: string) {
    const [row] = await this.db
      .select()
      .from(brands)
      .where(eq(brands.id, id))
      .limit(1);
    return row ?? null;
  }

  async findBySlug(slug: string, exceptId?: string) {
    const [row] = await this.db
      .select({ id: brands.id })
      .from(brands)
      .where(
        exceptId
          ? and(eq(brands.slug, slug), ne(brands.id, exceptId))
          : eq(brands.slug, slug),
      )
      .limit(1);
    return row ?? null;
  }

  async findByName(name: string, exceptId?: string) {
    const [row] = await this.db
      .select({ id: brands.id })
      .from(brands)
      .where(
        exceptId
          ? and(
              sql`lower(${brands.name}) = ${name.toLowerCase()}`,
              ne(brands.id, exceptId),
            )
          : sql`lower(${brands.name}) = ${name.toLowerCase()}`,
      )
      .limit(1);
    return row ?? null;
  }

  async countProducts(brandId: string) {
    const [row] = await this.db
      .select({ value: count() })
      .from(products)
      .where(eq(products.brandId, brandId));
    return Number(row?.value ?? 0);
  }

  async productCountOf(id: string) {
    const brand = await this.findById(id);
    if (!brand) return null;
    return { ...brand, productCount: await this.countProducts(id) };
  }

  create(
    values: typeof brands.$inferInsert,
    meta: CatalogWriteMeta,
  ): Promise<BrandRow> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx.insert(brands).values(values).returning();
      await recordCatalogWrite(
        tx,
        meta,
        { entity: 'brand', id: row!.id, action: 'created' },
        { after: brandSnapshot(row!) },
      );
      return row!;
    });
  }

  update(
    id: string,
    values: Partial<typeof brands.$inferInsert>,
    meta: CatalogWriteMeta,
    before: BrandRow,
  ): Promise<BrandRow> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(brands)
        .set({ ...values, updatedAt: new Date() })
        .where(eq(brands.id, id))
        .returning();
      await recordCatalogWrite(
        tx,
        meta,
        { entity: 'brand', id, action: 'updated' },
        { before: brandSnapshot(before), after: brandSnapshot(row!) },
      );
      return row!;
    });
  }

  delete(
    id: string,
    replacementId: string | null,
    meta: CatalogWriteMeta,
    before: BrandRow,
  ): Promise<void> {
    return this.db.transaction(async (tx) => {
      await tx
        .update(products)
        .set({ brandId: replacementId, updatedAt: new Date() })
        .where(eq(products.brandId, id));
      await tx.delete(brands).where(eq(brands.id, id));
      await recordCatalogWrite(
        tx,
        meta,
        { entity: 'brand', id, action: 'deleted' },
        { before: brandSnapshot(before), after: { replacementId } },
      );
    });
  }
}

function brandSnapshot(row: BrandRow): Record<string, unknown> {
  return {
    name: row.name,
    slug: row.slug,
    status: row.status,
    featured: row.featured,
    logoUrl: row.logoUrl,
  };
}
