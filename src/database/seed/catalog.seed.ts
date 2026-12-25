import { and, eq } from 'drizzle-orm';
import { toMoney } from '../../common/money/etb.js';
import { slugify } from '../../modules/catalog/slug.js';
import type { Transaction } from '../database.client.js';
import {
  attributeOptions,
  attributes,
  brands,
  categories,
  categoryAttributes,
  mediaFiles,
  productAccessories,
  productAttributeValues,
  productImages,
  productPriceHistory,
  products,
  skuRegistry,
  staffUsers,
  stockMovements,
} from '../schema/index.js';
import {
  CATALOG_BRANDS,
  CATALOG_PRODUCTS,
  SELECT_OPTIONS,
} from './catalog-data.js';

export interface CatalogSeedResult {
  brandsAdded: number;
  attributesAdded: number;
  productsAdded: number;
}

/**
 * Inserts the former admin catalog mock: brands, attributes, and products.
 * Existing slugs and SKUs are left alone so a re-run does not overwrite staff edits.
 */
export async function seedCatalogData(
  tx: Transaction,
  publicBucket: string,
): Promise<CatalogSeedResult> {
  const [admin] = await tx
    .select({ id: staffUsers.id })
    .from(staffUsers)
    .where(eq(staffUsers.role, 'SUPER_ADMIN'))
    .limit(1);

  let brandsAdded = 0;
  for (const brand of CATALOG_BRANDS) {
    const slug = slugify(brand.name);
    const [existing] = await tx
      .select({ id: brands.id })
      .from(brands)
      .where(eq(brands.slug, slug))
      .limit(1);
    if (existing) continue;
    await tx.insert(brands).values({
      name: brand.name,
      slug,
      logoUrl: brand.logoUrl,
      website: brand.website || null,
      country: brand.country || null,
      status: 'active',
      featured: brand.featured,
    });
    brandsAdded += 1;
  }

  const { ids: attributeIds, added: attributesAdded } =
    await seedAttributes(tx);
  await seedCategoryAttributes(tx, attributeIds);

  const brandRows = await tx
    .select({ id: brands.id, name: brands.name })
    .from(brands);
  const categoryRows = await tx
    .select({ id: categories.id, name: categories.name })
    .from(categories);
  const brandByName = new Map(brandRows.map((row) => [row.name, row.id]));
  const categoryByName = new Map(categoryRows.map((row) => [row.name, row.id]));

  let productsAdded = 0;
  for (const product of CATALOG_PRODUCTS) {
    const [existing] = await tx
      .select({ id: products.id })
      .from(products)
      .where(eq(products.sku, product.sku))
      .limit(1);
    if (existing) continue;

    const priceEtb = toMoney(product.priceEtb);
    const compareEtb =
      product.originalPriceEtb > product.priceEtb
        ? toMoney(product.originalPriceEtb)
        : '0.00';
    const [row] = await tx
      .insert(products)
      .values({
        name: product.name,
        slug: product.slug,
        sku: product.sku,
        brandId: brandByName.get(product.brand) ?? null,
        categoryId: categoryByName.get(product.category) ?? null,
        status: 'active',
        condition: 'New',
        featured: product.featured,
        badge: product.badge,
        shortDescription: product.shortDescription,
        description: product.description,
        priceEtb,
        compareEtb,
        stockQty: product.stockQty,
        reservedQty: 0,
        lowStockAt: 3,
        allowBackorder: false,
        warrantyMonths: product.warrantyMonths,
        publishedAt: new Date(),
      })
      .returning({ id: products.id });

    await tx.insert(skuRegistry).values({
      sku: product.sku,
      ownerKind: 'product',
      ownerId: row!.id,
    });

    for (const [index, url] of product.images.entries()) {
      const objectKey = `seed/product/${product.sku}/${index + 1}.jpg`;
      const [media] = await tx
        .insert(mediaFiles)
        .values({
          kind: 'product',
          bucket: publicBucket,
          objectKey,
          url,
          mimeType: 'image/jpeg',
          byteSize: 0,
          hasAlpha: false,
          uploadedByKind: admin ? 'staff' : null,
          uploadedBy: admin?.id ?? null,
        })
        .onConflictDoNothing({ target: mediaFiles.objectKey })
        .returning({ id: mediaFiles.id, url: mediaFiles.url });
      const mediaId =
        media?.id ??
        (
          await tx
            .select({ id: mediaFiles.id })
            .from(mediaFiles)
            .where(eq(mediaFiles.objectKey, objectKey))
            .limit(1)
        )[0]?.id;
      if (!mediaId) continue;
      await tx.insert(productImages).values({
        productId: row!.id,
        mediaId,
        url,
        alt: product.name,
        sortOrder: index,
      });
    }

    for (const [label, value] of product.specs) {
      const attributeId = attributeIds.get(label);
      if (!attributeId) continue;
      await tx.insert(productAttributeValues).values({
        productId: row!.id,
        attributeId,
        value,
      });
    }

    if (product.accessories.length > 0) {
      await tx.insert(productAccessories).values(
        product.accessories.map((label, index) => ({
          productId: row!.id,
          label,
          sortOrder: index,
        })),
      );
    }

    await tx.insert(productPriceHistory).values({
      productId: row!.id,
      priceEtb,
      compareEtb,
      staffUserId: admin?.id ?? null,
    });

    if (product.stockQty > 0) {
      await tx.insert(stockMovements).values({
        productId: row!.id,
        productName: product.name,
        sku: product.sku,
        delta: product.stockQty,
        quantityAfter: product.stockQty,
        reason: 'Product edit',
        note: 'Seed stock',
        staffUserId: admin?.id ?? null,
      });
    }

    productsAdded += 1;
  }

  await assignSeedProductsToChildCategories(tx);

  return {
    brandsAdded,
    attributesAdded,
    productsAdded,
  };
}

const PRODUCT_CHILD_CATEGORIES: Record<string, string> = {
  'dell-latitude-5440': 'business-laptops',
  'hp-probook-450-g10': 'business-laptops',
  'lenovo-thinkpad-e14': 'business-laptops',
  'game-slice': 'gaming-laptops',
  'tp-link-archer-ax73': 'routers',
  'cisco-catalyst-9200': 'switches',
  'ubiquiti-unifi-u6-pro': 'access-points',
};

/** Move demo products onto laptop/network children when they still sit on the parent. */
async function assignSeedProductsToChildCategories(tx: Transaction) {
  const parentSlugs = new Set(['laptops', 'networking']);
  for (const [productSlug, childSlug] of Object.entries(
    PRODUCT_CHILD_CATEGORIES,
  )) {
    const [product] = await tx
      .select({
        id: products.id,
        categoryId: products.categoryId,
      })
      .from(products)
      .where(eq(products.slug, productSlug))
      .limit(1);
    if (!product?.categoryId) continue;

    const [current] = await tx
      .select({ slug: categories.slug })
      .from(categories)
      .where(eq(categories.id, product.categoryId))
      .limit(1);
    if (!current || !parentSlugs.has(current.slug)) continue;

    const [child] = await tx
      .select({ id: categories.id })
      .from(categories)
      .where(eq(categories.slug, childSlug))
      .limit(1);
    if (!child) continue;

    await tx
      .update(products)
      .set({ categoryId: child.id })
      .where(eq(products.id, product.id));
  }
}

async function seedAttributes(tx: Transaction) {
  const labels = [
    ...new Set(
      CATALOG_PRODUCTS.flatMap((product) =>
        product.specs.map(([label]) => label),
      ),
    ),
  ];
  const ids = new Map<string, string>();
  let added = 0;

  for (const label of labels) {
    const slug = slugify(label);
    const preset = SELECT_OPTIONS[label];
    const used = CATALOG_PRODUCTS.flatMap((product) =>
      product.specs
        .filter(([name]) => name === label)
        .map(([, value]) => value),
    );
    const [existing] = await tx
      .select({ id: attributes.id })
      .from(attributes)
      .where(eq(attributes.slug, slug))
      .limit(1);
    let attributeId = existing?.id;
    if (!attributeId) {
      const [created] = await tx
        .insert(attributes)
        .values({
          name: label,
          slug,
          type: preset ? 'select' : 'text',
          required: false,
          filterable: Boolean(preset),
        })
        .returning({ id: attributes.id });
      attributeId = created!.id;
      added += 1;
    }
    ids.set(label, attributeId);

    if (!preset) continue;
    const options = [...new Set([...preset, ...used])];
    for (const [index, value] of options.entries()) {
      await tx
        .insert(attributeOptions)
        .values({ attributeId, value, sortOrder: index })
        .onConflictDoNothing({
          target: [attributeOptions.attributeId, attributeOptions.value],
        });
    }
  }

  return { ids, added };
}

async function seedCategoryAttributes(
  tx: Transaction,
  attributeIds: Map<string, string>,
) {
  const categoryRows = await tx
    .select({ id: categories.id, name: categories.name })
    .from(categories);

  for (const category of categoryRows) {
    const labels = [
      ...new Set(
        CATALOG_PRODUCTS.filter(
          (product) => product.category === category.name,
        ).flatMap((product) => product.specs.map(([label]) => label)),
      ),
    ];
    for (const [index, label] of labels.entries()) {
      const attributeId = attributeIds.get(label);
      if (!attributeId) continue;
      const [existing] = await tx
        .select({ categoryId: categoryAttributes.categoryId })
        .from(categoryAttributes)
        .where(
          and(
            eq(categoryAttributes.categoryId, category.id),
            eq(categoryAttributes.attributeId, attributeId),
          ),
        )
        .limit(1);
      if (existing) continue;
      await tx.insert(categoryAttributes).values({
        categoryId: category.id,
        attributeId,
        sortOrder: index,
      });
    }
  }
}
