import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { and, asc, desc, eq, gte, isNull, lte, or, sql } from 'drizzle-orm';
import { addisToday } from '../common/time/addis-today.js';
import type { Database } from '../database/database.client.js';
import { DB } from '../database/database.tokens.js';
import {
  brands,
  categories,
  deliveryZones,
  discountCodes,
  products,
  productVariants,
  vehicleTypes,
} from '../database/schema/index.js';
import { PricingService } from '../modules/delivery/pricing.service.js';
import { SAMPLE_IDS, SAMPLE_SLUGS } from './examples.js';

/**
 * What to write in place of the stand-ins, so that `Execute` works without
 * copying ids first. What cannot be found keeps its stand-in.
 */
export async function loadSamples(
  app: INestApplication,
): Promise<[placeholder: string, real: string][]> {
  const db = app.get<Database>(DB);
  const today = addisToday();
  const [product, brand, category, point, discount, vehicle, place] =
    await Promise.all([
      // In stock and without options, so it can be ordered as it is.
      db
        .select({ id: products.id, slug: products.slug })
        .from(products)
        .where(
          and(
            eq(products.status, 'active'),
            eq(products.prepayOnly, false),
            sql`${products.stockQty} - ${products.reservedQty} > 0`,
            sql`not exists (select 1 from ${productVariants} where ${productVariants.productId} = ${products.id})`,
          ),
        )
        .orderBy(asc(products.priceEtb))
        .limit(1),
      db.select({ id: brands.id }).from(brands).limit(1),
      db
        .select({ id: categories.id, slug: categories.slug })
        .from(categories)
        .where(eq(categories.status, 'active'))
        .orderBy(asc(categories.sortOrder))
        .limit(1),
      db
        .select({ id: deliveryZones.id })
        .from(deliveryZones)
        .where(
          and(eq(deliveryZones.active, true), eq(deliveryZones.isPickup, true)),
        )
        .orderBy(desc(deliveryZones.codAllowed))
        .limit(1),
      db
        .select({ code: discountCodes.code })
        .from(discountCodes)
        .where(
          and(
            eq(discountCodes.active, true),
            or(
              isNull(discountCodes.startsOn),
              lte(discountCodes.startsOn, today),
            ),
            or(isNull(discountCodes.endsOn), gte(discountCodes.endsOn, today)),
          ),
        )
        .limit(1),
      db
        .select({ id: vehicleTypes.id })
        .from(vehicleTypes)
        .where(eq(vehicleTypes.active, true))
        .orderBy(asc(vehicleTypes.sortOrder))
        .limit(1),
      app.get(PricingService).search('Bole', 1),
    ]).catch(() => [[], [], [], [], [], [], undefined] as const);
  const near = place?.items.find((item) => item.deliverable && item.codAllowed);

  return Object.entries({
    [SAMPLE_IDS.product]: product[0]?.id,
    [SAMPLE_SLUGS.product]: product[0]?.slug,
    [SAMPLE_IDS.brand]: brand[0]?.id,
    [SAMPLE_IDS.category]: category[0]?.id,
    [SAMPLE_SLUGS.category]: category[0]?.slug,
    [SAMPLE_IDS.collectionPoint]: point[0]?.id,
    [SAMPLE_SLUGS.discount]: discount[0]?.code,
    [SAMPLE_IDS.place]: near?.id,
    [SAMPLE_IDS.vehicleType]: vehicle[0]?.id,
    [SAMPLE_IDS.newKey]: randomUUID(),
  }).filter((pair): pair is [string, string] => pair[1] !== undefined);
}
