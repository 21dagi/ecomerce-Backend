import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  carts,
  customers,
  deliveryZones,
  guestIdentities,
  orders,
  payments,
  products,
} from '../../src/database/schema/index.js';
import { createTestApp, type TestAppContext } from './create-test-app.js';

describe('Schema constraints & triggers (e2e)', () => {
  let ctx: TestAppContext;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  beforeEach(async () => {
    await ctx.resetState();
  });

  afterAll(async () => {
    await ctx.close();
  });

  it('has all 104 base tables in public schema', async () => {
    const result = await ctx.db.execute<{ count: string }>(sql`
      SELECT count(*)::text AS count
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_type = 'BASE TABLE'
        AND table_name <> '__drizzle_migrations'
    `);
    const rows = Array.isArray(result) ? result : result.rows;
    expect(Number(rows[0]!.count)).toBe(104);
  });

  it('enforces partial unique index: at most one success payment per order', async () => {
    const [zone] = await ctx.db
      .insert(deliveryZones)
      .values({
        name: 'Bole',
        region: 'Addis Ababa',
        feeEtb: '100.00',
      })
      .returning();

    const [order] = await ctx.db
      .insert(orders)
      .values({
        orderNumber: 'GIBE-2026-1001',
        customerName: 'Abebe Bikila',
        phone: '+251911223344',
        zoneId: zone!.id,
        deliveryZoneName: zone!.name,
        deliveryRegion: zone!.region,
        deliveryAddress: 'Bole Medhanialem',
        fulfillmentType: 'Delivery',
        subtotalEtb: '1000.00',
        deliveryFeeEtb: '100.00',
        totalEtb: '1100.00',
        paymentMethod: 'CHAPA',
      })
      .returning();

    // Multiple failed payments on the same order are allowed.
    await ctx.db.insert(payments).values({
      orderId: order!.id,
      method: 'CHAPA',
      txRef: 'tx-fail-1',
      amountEtb: '1100.00',
      status: 'failed',
    });
    await ctx.db.insert(payments).values({
      orderId: order!.id,
      method: 'CHAPA',
      txRef: 'tx-fail-2',
      amountEtb: '1100.00',
      status: 'failed',
    });

    // First success payment succeeds.
    await ctx.db.insert(payments).values({
      orderId: order!.id,
      method: 'CHAPA',
      txRef: 'tx-ok-1',
      amountEtb: '1100.00',
      status: 'success',
    });

    // Second success payment on the same order must be rejected.
    await expect(
      ctx.db.insert(payments).values({
        orderId: order!.id,
        method: 'CHAPA',
        txRef: 'tx-ok-2',
        amountEtb: '1100.00',
        status: 'success',
      }),
    ).rejects.toThrow();
  });

  it('enforces carts_one_owner check (neither or both owners rejected)', async () => {
    const [customer] = await ctx.db
      .insert(customers)
      .values({ fullName: 'Test Customer', email: 'cart@gibe.et' })
      .returning();
    const [guest] = await ctx.db
      .insert(guestIdentities)
      .values({ guestTokenHash: 'guest-hash-1' })
      .returning();

    // Neither owner
    await expect(ctx.db.insert(carts).values({})).rejects.toThrow();

    // Both owners
    await expect(
      ctx.db.insert(carts).values({
        customerId: customer!.id,
        guestId: guest!.id,
      }),
    ).rejects.toThrow();

    // Exactly one owner succeeds
    const [validCart] = await ctx.db
      .insert(carts)
      .values({ customerId: customer!.id })
      .returning();
    expect(validCart!.customerId).toBe(customer!.id);
  });

  it('populates generated products.search_vector on insert and matches full-text query', async () => {
    const [inserted] = await ctx.db
      .insert(products)
      .values({
        name: 'ThinkPad X1 Carbon Gen 12',
        slug: 'thinkpad-x1-carbon-gen-12',
        sku: 'LEN-X1C-12',
        shortDescription: 'Ultralight business laptop',
        priceEtb: '125000.00',
      })
      .returning({ id: products.id });

    const matches = await ctx.db
      .select({ id: products.id })
      .from(products)
      .where(
        sql`${products.searchVector} @@ to_tsquery('simple', 'thinkpad & ultralight')`,
      );
    expect(matches.map((m) => m.id)).toEqual([inserted!.id]);

    const skuMatches = await ctx.db
      .select({ id: products.id })
      .from(products)
      .where(
        sql`${products.searchVector} @@ plainto_tsquery('simple', 'LEN-X1C-12')`,
      );
    expect(skuMatches.map((m) => m.id)).toEqual([inserted!.id]);

    const [row] = await ctx.db
      .select({ searchVector: products.searchVector })
      .from(products)
      .where(eq(products.id, inserted!.id));
    expect(row?.searchVector).toBeTruthy();
  });
});
