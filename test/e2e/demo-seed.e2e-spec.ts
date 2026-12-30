import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sqlRows } from '../../src/common/http/sql-rows.js';
import {
  deliveryPricing,
  orders,
  products,
} from '../../src/database/schema/index.js';
import { seedCatalogData } from '../../src/database/seed/catalog.seed.js';
import {
  addDemo,
  DemoError,
  removeDemo,
} from '../../src/database/seed/demo.seed.js';
import { seedReferenceData } from '../../src/database/seed/reference-data.seed.js';
import { seedVehicles } from '../../src/database/seed/vehicles.seed.js';
import { createTestApp, type TestAppContext } from './create-test-app.js';
import { addPlace, createStaffUser, seedAccessControl } from './factories.js';

/** It runs in the live shop, so it must leave no trace when it is removed. */
describe('demo data', () => {
  let ctx: TestAppContext;

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(() => ctx.close());
  beforeEach(async () => {
    await ctx.resetState();
    await seedAccessControl(ctx.db);
    await createStaffUser(ctx.db, ctx.env, {
      email: 'owner@example.com',
      password: 'made-up-password',
    });
    await ctx.db.transaction(async (tx) => {
      await seedReferenceData(tx, new Date());
      await seedVehicles(tx);
      await seedCatalogData(tx, 'gibe-public');
      await tx.insert(deliveryPricing).values({}).onConflictDoNothing();
    });
    await addPlace(ctx.db, { name: 'Megenagna', meters: 4_300 });
    await addPlace(ctx.db, { name: 'CMC', meters: 13_400 });
  });

  const add = () => ctx.db.transaction((tx) => addDemo(tx, ctx.env));

  /** A fingerprint of every table, except the counter of order numbers. */
  const snapshot = async () => {
    const tables = sqlRows<{ name: string }>(
      await ctx.db.execute(sql`
        select table_name as name from information_schema.tables
        where table_schema = 'public' and table_type = 'BASE TABLE'
          and table_name <> 'order_sequences' order by 1`),
    );
    const found: Record<string, string> = {};
    for (const { name } of tables) {
      const [row] = sqlRows<{ print: string }>(
        await ctx.db.execute(sql`
          select count(*) || ' ' || coalesce(md5(string_agg(t::text, '|' order by t::text)), '') as print
          from ${sql.identifier(name)} t`),
      );
      found[name] = row!.print;
    }
    return found;
  };

  it('leaves every table as it was after it is removed', async () => {
    const before = await snapshot();
    await add();
    expect(await snapshot()).not.toEqual(before);
    await ctx.db.transaction(removeDemo);
    expect(await snapshot()).toEqual(before);
  });

  it('shows orders in every status, without touching the stock', async () => {
    const stock = () =>
      ctx.db
        .select({
          id: products.id,
          stock: products.stockQty,
          reserved: products.reservedQty,
        })
        .from(products)
        .orderBy(products.id);
    const before = await stock();
    const added = await add();
    expect(added.orders).toBeGreaterThan(50);

    const rows = await ctx.db.select().from(orders);
    expect(new Set(rows.map((row) => row.stage))).toEqual(
      new Set([
        'new',
        'confirmed',
        'packed',
        'dispatched',
        'delivered',
        'cancelled',
      ]),
    );
    const now = Date.now();
    for (const row of rows) {
      const times = [
        row.placedAt,
        row.confirmedAt,
        row.packedAt,
        row.dispatchedAt,
        row.deliveredAt,
      ].filter((at) => at !== null);
      expect(times).toEqual(
        [...times].sort((a, b) => a.getTime() - b.getTime()),
      );
      expect(times.at(-1)!.getTime()).toBeLessThanOrEqual(now);
    }
    expect(new Set(rows.map((row) => row.orderNumber)).size).toBe(rows.length);
    expect(await stock()).toEqual(before);
    const [sent] = sqlRows<{ count: number }>(
      await ctx.db.execute(
        sql`select count(*)::int as count from outbox_events`,
      ),
    );
    expect(sent!.count).toBe(0);
  });

  it('is not added twice, and does not take a real order with it', async () => {
    await add();
    await expect(add()).rejects.toThrow(DemoError);

    const [demo] = await ctx.db.select().from(orders).limit(1);
    const { id: _id, ...values } = demo!;
    const [real] = await ctx.db
      .insert(orders)
      .values({
        ...values,
        orderNumber: 'GIBE-2026-9999',
        customerId: null,
        guestId: null,
      })
      .returning();
    await ctx.db.transaction(removeDemo);
    const left = await ctx.db
      .select()
      .from(orders)
      .where(eq(orders.id, real!.id));
    expect(left).toHaveLength(1);
  });
});
