import { eq } from 'drizzle-orm';
import type { Transaction } from '../database.client.js';
import { productSalesStats, products } from '../schema/index.js';

const SEEDED_SOLD: Record<string, number> = {
  'dell-latitude-5440': 186,
  'hp-probook-450-g10': 142,
  'lenovo-thinkpad-e14': 167,
  'tp-link-archer-ax73': 211,
  'cisco-catalyst-9200': 38,
  'ubiquiti-unifi-u6-pro': 94,
  'dell-poweredge-r740': 17,
  'hp-proliant-dl380': 14,
  'dell-27-inch-monitor': 73,
  'samsung-24-inch-monitor': 88,
  'logitech-mx-keys': 129,
  'logitech-mx-master-3s': 154,
  'canon-pixma-printer': 61,
  'epson-l3250-printer': 77,
  'samsung-external-ssd': 203,
  'usb-flash-drive': 248,
  'laptop-backpack': 91,
  'usb-c-hub': 176,
  'logitech-webcam': 64,
};

function fallbackSold(slug: string) {
  let hash = 0;
  for (const char of slug) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return 12 + (hash % 57);
}

/** Fill demo sold counts for products that still show 0 sold. */
export async function seedSalesStats(tx: Transaction): Promise<number> {
  const rows = await tx
    .select({ id: products.id, slug: products.slug })
    .from(products)
    .where(eq(products.status, 'active'));
  let updated = 0;
  for (const row of rows) {
    const [existing] = await tx
      .select({ soldQty: productSalesStats.soldQty })
      .from(productSalesStats)
      .where(eq(productSalesStats.productId, row.id))
      .limit(1);
    if (existing && existing.soldQty > 0) continue;
    const soldQty = SEEDED_SOLD[row.slug] ?? fallbackSold(row.slug);
    if (existing) {
      await tx
        .update(productSalesStats)
        .set({
          soldQty,
          orderCount: Math.max(1, Math.round(soldQty / 3)),
          lastSoldAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(productSalesStats.productId, row.id));
    } else {
      await tx.insert(productSalesStats).values({
        productId: row.id,
        soldQty,
        orderCount: Math.max(1, Math.round(soldQty / 3)),
        lastSoldAt: new Date(),
      });
    }
    updated += 1;
  }
  return updated;
}
