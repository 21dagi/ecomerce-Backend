import { and, eq, isNull } from 'drizzle-orm';
import type { Transaction } from '../database.client.js';
import {
  categories,
  couriers,
  deliveryZones,
  heroAds,
  mediaFiles,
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

const COURIERS = [
  {
    name: 'Abebe Delivery Team',
    phone: '+251911111222',
    vehicle: 'Motorbike',
    active: true,
  },
  {
    name: 'Gibe Express',
    phone: '+251922222333',
    vehicle: 'Van',
    active: true,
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
  childCategoriesAdded: number;
  categoryIconsAttached: number;
  zonesAdded: number;
  settingsAdded: boolean;
  orderSequence: { year: number; added: boolean };
  couriersAdded: number;
  adsAdded: number;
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

  const addedChildren = await seedChildCategories(tx);
  const categoryIconsAttached = await seedCategoryIcons(tx);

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

  const existingCouriers = await tx
    .select({ id: couriers.id, name: couriers.name })
    .from(couriers);
  const existingNames = new Set(existingCouriers.map((row) => row.name));
  const missingCouriers = COURIERS.filter((row) => !existingNames.has(row.name));
  const addedCouriers =
    missingCouriers.length === 0
      ? []
      : await tx
          .insert(couriers)
          .values([...missingCouriers])
          .returning({ id: couriers.id });

  const existingAds = await tx.select({ id: heroAds.id }).from(heroAds).limit(1);
  const addedAds =
    existingAds.length > 0
      ? []
      : await tx
          .insert(heroAds)
          .values(HERO_ADS)
          .returning({ id: heroAds.id });

  return {
    categoriesAdded: addedCategories.length,
    childCategoriesAdded: addedChildren,
    categoryIconsAttached,
    zonesAdded: addedZones.length,
    settingsAdded: addedSettings.length > 0,
    orderSequence: { year, added: addedSequence.length > 0 },
    couriersAdded: addedCouriers.length,
    adsAdded: addedAds.length,
  };
}

const HERO_ADS = [
  {
    name: 'Business laptops',
    kicker: 'Laptops for work and study',
    headline: 'Your next great workday starts here.',
    body: 'Explore business laptops for your desk, your commute, and everything in between.',
    buttonLabel: 'Explore laptops',
    href: '/market?category=Laptops',
    imageUrl: '/images/categories/laptops.png',
    status: 'live' as const,
    sortOrder: 1,
  },
  {
    name: 'Networking',
    kicker: 'Networking essentials',
    headline: 'Make every connection count.',
    body: 'Routers, switches, and access points for a more connected workspace.',
    buttonLabel: 'Explore networking',
    href: '/market?category=Networking',
    imageUrl: '/images/categories/networking.png',
    status: 'live' as const,
    sortOrder: 2,
  },
  {
    name: 'Desk setup',
    kicker: 'Build your desk setup',
    headline: 'More room for your best ideas.',
    body: 'Give your workspace a new perspective with monitors and everyday peripherals.',
    buttonLabel: 'Explore monitors',
    href: '/market?category=Monitors',
    imageUrl: '/images/categories/monitors.png',
    status: 'live' as const,
    sortOrder: 3,
  },
];

type ChildCategorySeed = {
  name: string;
  slug: string;
  nameAm: string;
  nameOm: string;
  shortLabel: string;
  description: string;
};

const LAPTOP_CHILDREN: ChildCategorySeed[] = [
  {
    name: 'Ultrabooks',
    slug: 'ultrabooks',
    nameAm: 'አልትራቡኮች',
    nameOm: 'Ultrabookota',
    shortLabel: 'Ultrabooks',
    description: 'Thin, light laptops for travel and all-day battery.',
  },
  {
    name: 'Business Laptops',
    slug: 'business-laptops',
    nameAm: 'የንግድ ላፕቶፖች',
    nameOm: 'Laaptooppii daldalaa',
    shortLabel: 'Business',
    description: 'Reliable work laptops for offices and hybrid teams.',
  },
  {
    name: 'Gaming Laptops',
    slug: 'gaming-laptops',
    nameAm: 'የጨዋታ ላፕቶፖች',
    nameOm: 'Laaptooppii taphaa',
    shortLabel: 'Gaming',
    description: 'High-refresh machines for games and graphics work.',
  },
  {
    name: 'Student Laptops',
    slug: 'student-laptops',
    nameAm: 'የተማሪ ላፕቶፖች',
    nameOm: 'Laaptooppii barattootaa',
    shortLabel: 'Student',
    description: 'Everyday laptops for class, study, and campus life.',
  },
  {
    name: '2-in-1 Convertibles',
    slug: 'two-in-one-laptops',
    nameAm: '2-በ-1 ላፕቶፖች',
    nameOm: 'Laaptooppii 2-in-1',
    shortLabel: '2-in-1',
    description: 'Touch convertibles that fold between laptop and tablet.',
  },
  {
    name: 'Mobile Workstations',
    slug: 'mobile-workstations',
    nameAm: 'ተንቀሳቃሽ የሥራ ጣቢያዎች',
    nameOm: 'Iddoo hojii socho\'aa',
    shortLabel: 'Workstations',
    description: 'Power laptops for CAD, development, and heavy multitasking.',
  },
  {
    name: 'Lightweight Laptops',
    slug: 'lightweight-laptops',
    nameAm: 'ቀላል ላፕቶፖች',
    nameOm: 'Laaptooppii salphaa',
    shortLabel: 'Lightweight',
    description: 'Compact notebooks that stay easy to carry.',
  },
  {
    name: 'Chromebooks',
    slug: 'chromebooks',
    nameAm: 'ክሮምቡኮች',
    nameOm: 'Chromebookota',
    shortLabel: 'Chromebooks',
    description: 'Simple Chrome OS laptops for browsing and documents.',
  },
  {
    name: 'Creator Laptops',
    slug: 'creator-laptops',
    nameAm: 'የፈጣሪ ላፕቶፖች',
    nameOm: 'Laaptooppii uumuu',
    shortLabel: 'Creators',
    description: 'Color-accurate laptops for photo, video, and design.',
  },
];

const NETWORK_CHILDREN: ChildCategorySeed[] = [
  {
    name: 'Routers',
    slug: 'routers',
    nameAm: 'ራውተሮች',
    nameOm: 'Raawutaroota',
    shortLabel: 'Routers',
    description: 'Wi-Fi routers for homes, shops, and small offices.',
  },
  {
    name: 'Switches',
    slug: 'switches',
    nameAm: 'ስዊቾች',
    nameOm: 'Siwiichota',
    shortLabel: 'Switches',
    description: 'Managed and unmanaged switches for wired networks.',
  },
  {
    name: 'Access Points',
    slug: 'access-points',
    nameAm: 'የመዳረሻ ነጥቦች',
    nameOm: 'Qabxiiwwan seensaa',
    shortLabel: 'Access points',
    description: 'Ceiling and wall access points for wider Wi-Fi coverage.',
  },
  {
    name: 'Firewalls',
    slug: 'firewalls',
    nameAm: 'ፋየርዎሎች',
    nameOm: 'Faayerwoolota',
    shortLabel: 'Firewalls',
    description: 'Network security appliances for office perimeters.',
  },
  {
    name: 'Mesh Wi-Fi',
    slug: 'mesh-wifi',
    nameAm: 'ሜሽ ዋይፋይ',
    nameOm: 'Wi-Fi meshii',
    shortLabel: 'Mesh',
    description: 'Multi-node Wi-Fi kits for whole-building coverage.',
  },
  {
    name: 'Network Cables',
    slug: 'network-cables',
    nameAm: 'የኔትወርክ ገመዶች',
    nameOm: 'Funyoo neetworkii',
    shortLabel: 'Cables',
    description: 'Ethernet and fiber patch cables for clean installs.',
  },
  {
    name: 'Network Adapters',
    slug: 'network-adapters',
    nameAm: 'የኔትወርክ አስማሚዎች',
    nameOm: 'Adaptaara neetworkii',
    shortLabel: 'Adapters',
    description: 'USB and PCIe adapters for extra wired or wireless ports.',
  },
  {
    name: 'PoE Injectors',
    slug: 'poe-injectors',
    nameAm: 'PoE ኢንጀክተሮች',
    nameOm: 'Injeektara PoE',
    shortLabel: 'PoE',
    description: 'Power-over-Ethernet injectors for cameras and access points.',
  },
  {
    name: 'Modems',
    slug: 'modems',
    nameAm: 'ሞደሞች',
    nameOm: 'Modemoota',
    shortLabel: 'Modems',
    description: 'DSL, fiber, and LTE modems for internet handoff.',
  },
  {
    name: 'Racks & Cabinets',
    slug: 'racks-cabinets',
    nameAm: 'ራኮች እና ካቢኔቶች',
    nameOm: 'Raakkii fi kaabineetota',
    shortLabel: 'Racks',
    description: 'Wall and floor racks for switches, patch panels, and UPS units.',
  },
];

const CHILD_CATEGORY_GROUPS = [
  { parentSlug: 'laptops', items: LAPTOP_CHILDREN },
  { parentSlug: 'networking', items: NETWORK_CHILDREN },
] as const;

function categoryIconUrl(slug: string): string {
  return `/images/categories/${slug}.png`;
}

async function seedChildCategories(tx: Transaction): Promise<number> {
  let added = 0;
  for (const group of CHILD_CATEGORY_GROUPS) {
    const [parent] = await tx
      .select({ id: categories.id })
      .from(categories)
      .where(eq(categories.slug, group.parentSlug))
      .limit(1);
    if (!parent) continue;

    for (const [index, child] of group.items.entries()) {
      const [existing] = await tx
        .select({ id: categories.id })
        .from(categories)
        .where(eq(categories.slug, child.slug))
        .limit(1);
      if (existing) continue;
      await tx.insert(categories).values({
        parentId: parent.id,
        name: child.name,
        nameAm: child.nameAm,
        nameOm: child.nameOm,
        shortLabel: child.shortLabel,
        slug: child.slug,
        description: child.description,
        sortOrder: index + 1,
      });
      added += 1;
    }
  }
  return added;
}

async function seedCategoryIcons(tx: Transaction): Promise<number> {
  const slugs = [
    ...CATEGORIES.map((category) => category.name.toLowerCase()),
    ...LAPTOP_CHILDREN.map((child) => child.slug),
    ...NETWORK_CHILDREN.map((child) => child.slug),
  ];
  let attached = 0;

  for (const slug of slugs) {
    const [category] = await tx
      .select({
        id: categories.id,
        featuredImageMediaId: categories.featuredImageMediaId,
      })
      .from(categories)
      .where(eq(categories.slug, slug))
      .limit(1);
    if (!category) continue;

    const url = categoryIconUrl(slug);
    if (category.featuredImageMediaId) {
      await tx
        .update(mediaFiles)
        .set({
          url,
          mimeType: 'image/png',
          hasAlpha: true,
        })
        .where(eq(mediaFiles.id, category.featuredImageMediaId));
      continue;
    }

    const objectKey = `seed/category/${slug}.png`;
    const [inserted] = await tx
      .insert(mediaFiles)
      .values({
        kind: 'category',
        bucket: 'gibe-public',
        objectKey,
        url,
        mimeType: 'image/png',
        byteSize: 0,
        hasAlpha: true,
      })
      .onConflictDoNothing({ target: mediaFiles.objectKey })
      .returning({ id: mediaFiles.id });
    const mediaId =
      inserted?.id ??
      (
        await tx
          .select({ id: mediaFiles.id })
          .from(mediaFiles)
          .where(eq(mediaFiles.objectKey, objectKey))
          .limit(1)
      )[0]?.id;
    if (!mediaId) continue;

    const updated = await tx
      .update(categories)
      .set({ featuredImageMediaId: mediaId })
      .where(
        and(
          eq(categories.id, category.id),
          isNull(categories.featuredImageMediaId),
        ),
      )
      .returning({ id: categories.id });
    if (updated.length > 0) attached += 1;
  }

  return attached;
}

function calendarYear(date: Date, timeZone: string): number {
  return Number(
    new Intl.DateTimeFormat('en', { timeZone, year: 'numeric' }).format(date),
  );
}
