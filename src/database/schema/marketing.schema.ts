import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, id, money, timestamptz, updatedAt } from './_columns.js';
import { table } from './_table.js';
import { adEventType, adStatus, discountKind } from './enums.js';
import { customers, staffUsers } from './identity.schema.js';
import { mediaFiles } from './operations.schema.js';
import { orders } from './orders.schema.js';

// docs/db/07-marketing.md. Visit, order and sales totals are counted from
// events and attributions, never typed in. Dates are Addis Ababa days.

/**
 * Homepage hero ads. Public list: live, inside the date window, by
 * `sort_order`. Images are PNG or WebP with alpha.
 */
export const heroAds = table(
  'hero_ads',
  {
    id: id(),
    /** Internal name. */
    name: text().notNull(),
    kicker: text(),
    headline: text().notNull(),
    body: text(),
    buttonLabel: text(),
    href: text(),
    imageMediaId: uuid().references(() => mediaFiles.id),
    /** Public URL cache. */
    imageUrl: text(),
    status: adStatus().notNull().default('draft'),
    sortOrder: integer().notNull().default(0),
    startsOn: date(),
    endsOn: date(),
    placement: text().notNull().default('home_hero'),
    createdBy: uuid().references(() => staffUsers.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex().on(t.placement, t.sortOrder),
    index().on(t.placement, t.status, t.sortOrder),
    check(
      'hero_ads_window_check',
      sql`${t.endsOn} is null or ${t.startsOn} is null or ${t.endsOn} >= ${t.startsOn}`,
    ),
  ],
);

/** Ad impressions and clicks. Shopper ids are analytics keys, not FKs. */
export const adEvents = table(
  'ad_events',
  {
    id: id(),
    adId: uuid()
      .notNull()
      .references(() => heroAds.id),
    eventType: adEventType().notNull(),
    customerId: uuid(),
    guestId: uuid(),
    sessionKey: text(),
    pagePath: text(),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.adId, t.createdAt),
    index().on(t.eventType, t.createdAt),
  ],
);

/** Rebuilt from `ad_events`. */
export const adDailyStats = table(
  'ad_daily_stats',
  {
    adId: uuid()
      .notNull()
      .references(() => heroAds.id, { onDelete: 'cascade' }),
    day: date().notNull(),
    impressions: integer().notNull().default(0),
    clicks: integer().notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.adId, t.day] })],
);

/**
 * Codes are uppercase (checked). `used_count` is a cache that only grows when
 * an order is paid; `discount_redemptions` is the record.
 */
export const discountCodes = table(
  'discount_codes',
  {
    id: id(),
    code: text().notNull().unique(),
    kind: discountKind().notNull(),
    value: money().notNull(),
    minOrderEtb: money().notNull().default('0'),
    /** 0 means unlimited. */
    usageLimit: integer().notNull().default(0),
    usedCount: integer().notNull().default(0),
    startsOn: date(),
    endsOn: date(),
    active: boolean().notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('discount_codes_code_uppercase', sql`${t.code} = upper(${t.code})`),
    check(
      'discount_codes_value_check',
      sql`${t.value} > 0 and (${t.kind} <> 'percent' or ${t.value} <= 100)`,
    ),
    check('discount_codes_min_order_check', sql`${t.minOrderEtb} >= 0`),
    check(
      'discount_codes_usage_check',
      sql`${t.usageLimit} >= 0 and ${t.usedCount} >= 0`,
    ),
    check(
      'discount_codes_window_check',
      sql`${t.endsOn} is null or ${t.startsOn} is null or ${t.endsOn} >= ${t.startsOn}`,
    ),
  ],
);

/** One row per paid order that used a code, written when payment succeeds. */
export const discountRedemptions = table(
  'discount_redemptions',
  {
    id: id(),
    discountId: uuid()
      .notNull()
      .references(() => discountCodes.id),
    orderId: uuid()
      .notNull()
      .unique()
      .references(() => orders.id),
    customerId: uuid().references(() => customers.id, {
      onDelete: 'set null',
    }),
    phone: text().notNull(),
    amountEtb: money().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.discountId),
    index().on(t.customerId),
    check('discount_redemptions_amount_check', sql`${t.amountEtb} > 0`),
  ],
);

/** `code` becomes `utm_campaign` on the copied link. */
export const campaigns = table('campaigns', {
  id: id(),
  name: text().notNull(),
  /** Facebook, TikTok, Telegram, Instagram, LinkedIn. */
  source: text().notNull(),
  medium: text().notNull(),
  code: text().notNull().unique(),
  landingPath: text().notNull().default('/'),
  active: boolean().notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Counted once per session and campaign, so a refresh does not count twice. */
export const campaignVisits = table(
  'campaign_visits',
  {
    id: id(),
    /** Null when the code is unknown. */
    campaignId: uuid().references(() => campaigns.id),
    sessionKey: text().notNull(),
    customerId: uuid(),
    guestId: uuid(),
    landingUrl: text(),
    utmSource: text(),
    utmMedium: text(),
    utmCampaign: text().notNull(),
    utmContent: text(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex().on(t.sessionKey, t.utmCampaign),
    index().on(t.campaignId),
    index().on(t.createdAt),
  ],
);

/** The campaign that brought the shopper in, so checkout can copy it later. */
export const campaignTouches = table(
  'campaign_touches',
  {
    id: id(),
    sessionKey: text().notNull().unique(),
    customerId: uuid(),
    guestId: uuid(),
    campaignId: uuid().references(() => campaigns.id),
    utmSource: text(),
    utmMedium: text(),
    utmCampaign: text(),
    utmContent: text(),
    landingUrl: text(),
    touchedAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [index().on(t.campaignId)],
);

/** One row per order. Reports group sales by campaign. */
export const orderAttributions = table(
  'order_attributions',
  {
    orderId: uuid()
      .primaryKey()
      .references(() => orders.id),
    campaignId: uuid().references(() => campaigns.id),
    utmSource: text(),
    utmMedium: text(),
    utmCampaign: text(),
    utmContent: text(),
    landingUrl: text(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.utmSource, t.utmCampaign), index().on(t.campaignId)],
);

export const campaignDailyStats = table(
  'campaign_daily_stats',
  {
    campaignId: uuid()
      .notNull()
      .references(() => campaigns.id, { onDelete: 'cascade' }),
    day: date().notNull(),
    visits: integer().notNull().default(0),
    orders: integer().notNull().default(0),
    salesEtb: money().notNull().default('0'),
  },
  (t) => [primaryKey({ columns: [t.campaignId, t.day] })],
);
