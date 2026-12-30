import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  numeric,
  primaryKey,
  smallint,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, id, timestamptz, updatedAt } from './_columns.js';
import { table } from './_table.js';
import { deliveryOriginStatus, distanceSource, placeKind } from './enums.js';
import { staffUsers } from './identity.schema.js';

// docs/db/12-places-and-delivery-prices.md

const fee = () => numeric({ precision: 10, scale: 2, mode: 'string' });
const km = () => numeric({ precision: 5, scale: 1, mode: 'number' });

/** Places a customer can choose, from OpenStreetMap or added by staff. */
export const places = table(
  'places',
  {
    id: id(),
    /** The OpenStreetMap object, for example `n123`. Null: staff added it. */
    sourceKey: text().unique(),
    name: text().notNull(),
    nameAm: text(),
    /** Other names people use. */
    aliases: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    kind: placeKind().notNull(),
    /** The part of town, to tell places with the same name apart. */
    area: text(),
    lat: doublePrecision().notNull(),
    lng: doublePrecision().notNull(),
    /** 0 to 100. Well-known places come first. */
    importance: smallint().notNull().default(50),
    /** Every name in one spelling, written by `placeSearchText`. */
    searchText: text().notNull(),
    hidden: boolean().notNull().default(false),
    /** Changed by staff. Loading a newer map leaves it alone. */
    edited: boolean().notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('places_search_text_trgm_idx').using(
      'gin',
      sql`${t.searchText} gin_trgm_ops`,
    ),
    index().on(t.importance),
    // The nearest place to a phone's location.
    index().on(t.lat, t.lng),
    check('places_lat_check', sql`${t.lat} between 3 and 15`),
    check('places_lng_check', sql`${t.lng} between 32 and 49`),
    check('places_importance_check', sql`${t.importance} between 0 and 100`),
  ],
);

/**
 * Where deliveries start. A new one is `calculating` until the distance to
 * every place is known. Until then the old one stays `active`.
 */
export const deliveryOrigins = table(
  'delivery_origins',
  {
    id: id(),
    name: text().notNull(),
    lat: doublePrecision().notNull(),
    lng: doublePrecision().notNull(),
    status: deliveryOriginStatus().notNull().default('calculating'),
    /** Why the calculation waits. It is tried again every minute. */
    lastError: text(),
    createdBy: uuid().references(() => staffUsers.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('delivery_origins_status_key').on(t.status)],
);

/** Calculated once, so checkout only reads it. */
export const placeDistances = table(
  'place_distances',
  {
    originId: uuid()
      .notNull()
      .references(() => deliveryOrigins.id, { onDelete: 'cascade' }),
    placeId: uuid()
      .notNull()
      .references(() => places.id, { onDelete: 'cascade' }),
    meters: integer().notNull(),
    source: distanceSource().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.originId, t.placeId] }),
    index().on(t.placeId),
    check('place_distances_meters_check', sql`${t.meters} >= 0`),
  ],
);

/** The single row of delivery prices. The defaults are the starting prices. */
export const deliveryPricing = table(
  'delivery_pricing',
  {
    id: id(),
    pricePerKmEtb: fee().notNull().default('40.00'),
    /** Only the distance beyond it is paid. */
    freeKm: km().notNull().default(3),
    /** Added once, when the place is beyond the free distance. */
    startingFeeEtb: fee().notNull().default('0.00'),
    /** The least a delivery costs, also within the free distance. */
    minimumFeeEtb: fee().notNull().default('0.00'),
    /** Fees are rounded up to a multiple of this many birr. */
    roundToEtb: integer().notNull().default(5),
    maxKm: km().notNull().default(30),
    codMaxKm: km().notNull().default(15),
    sameDayMaxKm: km().notNull().default(10),
    /** Days for a place beyond the same-day distance. */
    laterDays: integer().notNull().default(1),
    /** Added to a straight line, because roads are longer. */
    straightMarginPercent: integer().notNull().default(30),
    updatedBy: uuid().references(() => staffUsers.id),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('delivery_pricing_single_row').on(sql`(true)`),
    check(
      'delivery_pricing_fees_check',
      sql`${t.pricePerKmEtb} >= 0 and ${t.startingFeeEtb} >= 0 and ${t.minimumFeeEtb} >= 0 and ${t.roundToEtb} > 0`,
    ),
    check(
      'delivery_pricing_km_check',
      sql`${t.freeKm} >= 0 and ${t.maxKm} > 0 and ${t.codMaxKm} >= 0 and ${t.sameDayMaxKm} >= 0`,
    ),
    check(
      'delivery_pricing_other_check',
      sql`${t.laterDays} >= 1 and ${t.straightMarginPercent} >= 0`,
    ),
  ],
);

/** What customers looked for and did not find, so staff can add it. */
export const placeSearchMisses = table(
  'place_search_misses',
  {
    id: id(),
    /** One spelling per search, as in `places.search_text`. */
    searchKey: text().notNull().unique(),
    /** As the last customer typed it. */
    query: text().notNull(),
    times: integer().notNull().default(1),
    createdAt: createdAt(),
    lastAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [index().on(t.times), index().on(t.lastAt)],
);
