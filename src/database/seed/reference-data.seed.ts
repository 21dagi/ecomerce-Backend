import type { Transaction } from '../database.client.js';
import {
  categories,
  deliveryZones,
  orderSequences,
  storeSettings,
} from '../schema/index.js';

// Reference data copied from the storefront's current hard-coded values:
// categories and translations (features/marketplace/lib/storefront-language.tsx),
// zones (features/gibe/data/delivery.ts) and settings
// (features/gibe/settings/settings-store.ts). Inserts skip rows that already
// exist, so staff edits survive a re-run.

const STORE_TIMEZONE = 'Africa/Addis_Ababa';

/** The first public order number of a year is `GIBE-{year}-1001`. */
const ORDER_SEQUENCE_START = 1000;

const CATEGORIES = [
  { name: 'Laptops', nameOm: 'Laaptooppii', nameAm: 'ላፕቶፖች' },
  { name: 'Networking', nameOm: 'Neetworkii', nameAm: 'ኔትወርክ' },
  { name: 'Servers', nameOm: 'Sarvaroota', nameAm: 'ሰርቨሮች' },
  { name: 'Monitors', nameOm: 'Iskiriinota', nameAm: 'ሞኒተሮች' },
  {
    name: 'Peripherals',
    nameOm: 'Meeshaalee dabalataa',
    nameAm: 'ተጨማሪ መሣሪያዎች',
  },
  { name: 'Printers', nameOm: 'Piriintaroota', nameAm: 'ፕሪንተሮች' },
  { name: 'Storage', nameOm: 'Kuusaa', nameAm: 'ማከማቻ' },
  { name: 'Accessories', nameOm: "Mi'oota gargaarsaa", nameAm: 'መለዋወጫዎች' },
] as const;

const DELIVERY_ZONES = [
  {
    name: 'Bole',
    feeEtb: '250.00',
    estimatedDays: 1,
    codAllowed: true,
    isPickup: false,
  },
  {
    name: 'Kirkos',
    feeEtb: '200.00',
    estimatedDays: 1,
    codAllowed: true,
    isPickup: false,
  },
  {
    name: 'Arada',
    feeEtb: '150.00',
    estimatedDays: 1,
    codAllowed: true,
    isPickup: false,
  },
  {
    name: 'Yeka',
    feeEtb: '300.00',
    estimatedDays: 1,
    codAllowed: true,
    isPickup: false,
  },
  {
    name: 'Nifas Silk-Lafto',
    feeEtb: '350.00',
    estimatedDays: 1,
    codAllowed: true,
    isPickup: false,
  },
  {
    name: 'Sidist Kilo pickup desk',
    feeEtb: '0.00',
    estimatedDays: 0,
    codAllowed: false,
    isPickup: true,
  },
] as const;

const STORE_SETTINGS = {
  storeName: 'Gibe-market',
  supportEmail: 'support@gibe.et',
  supportPhone: '+251911000000',
  pickupNote: 'Sidist Kilo pickup desk',
  smsProvider: 'AfroMessage',
  orderSms:
    'Gibe: order {order} received. We will confirm your Chapa payment shortly.',
  paymentSms: 'Gibe: payment for order {order} is confirmed. Thank you.',
  dispatchSms: 'Gibe: order {order} is on the way with {courier}, {phone}.',
  telegramUrl: 'https://t.me/gibemarket',
  whatsappUrl: 'https://wa.me/251911000000',
  reservationMinutes: 30,
  currency: 'ETB',
  timezone: STORE_TIMEZONE,
} as const;

export interface ReferenceDataSeedResult {
  categoriesAdded: number;
  zonesAdded: number;
  settingsAdded: boolean;
  orderSequence: { year: number; added: boolean };
}

export async function seedReferenceData(
  tx: Transaction,
  now: Date,
): Promise<ReferenceDataSeedResult> {
  const addedCategories = await tx
    .insert(categories)
    .values(
      CATEGORIES.map((category, index) => ({
        ...category,
        slug: category.name.toLowerCase(),
        sortOrder: index + 1,
      })),
    )
    .onConflictDoNothing({ target: categories.slug })
    .returning({ id: categories.id });

  const addedZones = await tx
    .insert(deliveryZones)
    .values(
      DELIVERY_ZONES.map((zone, index) => ({
        ...zone,
        region: 'Addis Ababa',
        sortOrder: index + 1,
      })),
    )
    .onConflictDoNothing({ target: [deliveryZones.region, deliveryZones.name] })
    .returning({ id: deliveryZones.id });

  // The table holds one row (unique index on a constant), so any conflict
  // means the settings already exist.
  const addedSettings = await tx
    .insert(storeSettings)
    .values(STORE_SETTINGS)
    .onConflictDoNothing()
    .returning({ id: storeSettings.id });

  const year = calendarYear(now, STORE_TIMEZONE);
  const addedSequence = await tx
    .insert(orderSequences)
    .values({ year, lastValue: ORDER_SEQUENCE_START })
    .onConflictDoNothing({ target: orderSequences.year })
    .returning({ year: orderSequences.year });

  return {
    categoriesAdded: addedCategories.length,
    zonesAdded: addedZones.length,
    settingsAdded: addedSettings.length > 0,
    orderSequence: { year, added: addedSequence.length > 0 },
  };
}

function calendarYear(date: Date, timeZone: string): number {
  return Number(
    new Intl.DateTimeFormat('en', { timeZone, year: 'numeric' }).format(date),
  );
}
