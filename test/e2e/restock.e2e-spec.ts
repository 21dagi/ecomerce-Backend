import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  brands,
  categories,
  deliveryZones,
  products,
  productVariants,
  staffUsers,
  stockMovements,
  stockReceipts,
} from '../../src/database/schema/index.js';
import { createTestApp, type TestAppContext } from './create-test-app.js';
import {
  createStaffUser,
  extractCookies,
  firstCookiePair,
  seedAccessControl,
} from './factories.js';

const ORIGIN = 'http://localhost:3001';

type Role = NonNullable<typeof staffUsers.$inferInsert.role>;

describe('Add existing product and product history (e2e)', () => {
  let ctx: TestAppContext;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  beforeEach(async () => {
    await ctx.resetState();
    await seedAccessControl(ctx.db);
  });

  afterAll(async () => {
    await ctx.close();
  });

  async function staff(
    role: Role = 'SUPER_ADMIN',
    fullName = 'Sara Bekele',
  ): Promise<string> {
    const email = `${role.toLowerCase()}@gibe.et`;
    const password = 'admin-password-1234';
    await createStaffUser(ctx.db, ctx.env, { email, password, role, fullName });
    const login = await ctx.http
      .post('/admin/auth/login')
      .set('Origin', ORIGIN)
      .send({ email, password })
      .expect(200);
    return firstCookiePair(login.headers['set-cookie']);
  }

  async function addCategory(name: string, parentId: string | null = null) {
    const [row] = await ctx.db
      .insert(categories)
      .values({ name, slug: name.toLowerCase(), parentId })
      .returning();
    return row!.id;
  }

  async function addBrand(name: string) {
    const [row] = await ctx.db
      .insert(brands)
      .values({ name, slug: name.toLowerCase() })
      .returning();
    return row!.id;
  }

  async function addProduct(over: Partial<typeof products.$inferInsert> = {}) {
    const sku = `SKU-${randomUUID().slice(0, 8)}`;
    const [row] = await ctx.db
      .insert(products)
      .values({
        name: 'Latitude 5440',
        slug: sku.toLowerCase(),
        sku,
        status: 'active',
        priceEtb: '45000.00',
        stockQty: 2,
        ...over,
      })
      .returning();
    return row!.id;
  }

  async function addVariant(
    productId: string,
    over: Partial<typeof productVariants.$inferInsert> = {},
  ) {
    const [row] = await ctx.db
      .insert(productVariants)
      .values({
        productId,
        name: '16 GB',
        sku: `VAR-${randomUUID().slice(0, 8)}`,
        stockQty: 1,
        ...over,
      })
      .returning();
    return row!.id;
  }

  const get = (cookie: string, path: string) =>
    ctx.http.get(path).set('Cookie', cookie);

  function post(cookie: string, path: string, body: object = {}) {
    return ctx.http
      .post(path)
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send(body);
  }

  const restock = (cookie: string, body: object) =>
    post(cookie, '/admin/inventory/receipts', {
      requestId: randomUUID(),
      ...body,
    });

  async function stockOf(productId: string) {
    const [row] = await ctx.db
      .select({ stock: products.stockQty })
      .from(products)
      .where(eq(products.id, productId));
    return row!.stock;
  }

  describe('finding products', () => {
    it('lists only the brands that have products in the category', async () => {
      const cookie = await staff();
      const laptops = await addCategory('Laptops');
      const gaming = await addCategory('Gaming', laptops);
      const phones = await addCategory('Phones');
      const dell = await addBrand('Dell');
      const asus = await addBrand('Asus');
      const samsung = await addBrand('Samsung');
      await addProduct({ categoryId: laptops, brandId: dell });
      await addProduct({ categoryId: laptops, brandId: dell });
      await addProduct({ categoryId: gaming, brandId: asus });
      await addProduct({ categoryId: laptops });
      await addProduct({ categoryId: phones, brandId: samsung });
      // An archived product does not bring its brand back.
      await addProduct({
        categoryId: laptops,
        brandId: samsung,
        status: 'archived',
      });

      const found = await get(
        cookie,
        `/admin/inventory/restock/brands?categoryId=${laptops}`,
      ).expect(200);
      expect(found.body.items).toEqual([
        { id: asus, name: 'Asus', productCount: 1 },
        { id: dell, name: 'Dell', productCount: 2 },
        { id: 'none', name: 'No brand', productCount: 1 },
      ]);

      const sub = await get(
        cookie,
        `/admin/inventory/restock/brands?categoryId=${gaming}`,
      ).expect(200);
      expect(sub.body.items.map((item: { id: string }) => item.id)).toEqual([
        asus,
      ]);
    });

    it('filters by brand and lists each active variant', async () => {
      const cookie = await staff();
      const laptops = await addCategory('Laptops');
      const dell = await addBrand('Dell');
      const asus = await addBrand('Asus');
      const plain = await addProduct({
        name: 'A plain',
        categoryId: laptops,
        brandId: dell,
        stockQty: 0,
      });
      const withVariants = await addProduct({
        name: 'B variants',
        categoryId: laptops,
        brandId: dell,
      });
      const small = await addVariant(withVariants, { stockQty: 3 });
      await addVariant(withVariants, { name: 'Old', isActive: false });
      const other = await addProduct({
        name: 'C other',
        categoryId: laptops,
        brandId: asus,
      });
      const unbranded = await addProduct({
        name: 'D none',
        categoryId: laptops,
      });

      const path = `/admin/inventory/restock/products?categoryId=${laptops}`;
      const all = await get(cookie, path).expect(200);
      expect(all.body.hasMore).toBe(false);
      expect(
        all.body.items.map((item: { productId: string }) => item.productId),
      ).toEqual([plain, withVariants, other, unbranded]);

      const mine = await get(cookie, `${path}&brands=${dell}`).expect(200);
      expect(mine.body.items).toHaveLength(2);
      expect(mine.body.items[0]).toMatchObject({
        productId: plain,
        variantId: null,
        stockQty: 0,
      });
      expect(mine.body.items[1]).toMatchObject({
        productId: withVariants,
        variantId: small,
        variantName: '16 GB',
        stockQty: 3,
      });

      const mixed = await get(cookie, `${path}&brands=${asus},none`).expect(
        200,
      );
      expect(
        mixed.body.items.map((item: { productId: string }) => item.productId),
      ).toEqual([other, unbranded]);
    });
  });

  describe('adding stock', () => {
    it('adds to products and variants and records one receipt', async () => {
      const cookie = await staff();
      const productId = await addProduct({ stockQty: 2 });
      const parent = await addProduct({ name: 'XPS' });
      const variantId = await addVariant(parent, { stockQty: 1 });

      const saved = await restock(cookie, {
        note: 'Invoice 77',
        items: [
          { productId, quantity: 5 },
          { productId: parent, variantId, quantity: 4 },
        ],
      });
      expect(saved.status, JSON.stringify(saved.body)).toBe(201);
      expect(saved.body.repeated).toBe(false);
      expect(saved.body.receipt).toMatchObject({ lineCount: 2, unitCount: 9 });
      expect(await stockOf(productId)).toBe(7);
      const [variant] = await ctx.db
        .select()
        .from(productVariants)
        .where(eq(productVariants.id, variantId));
      expect(variant!.stockQty).toBe(5);

      const rows = await ctx.db.select().from(stockMovements);
      expect(rows).toHaveLength(2);
      expect(new Set(rows.map((row) => row.receiptId))).toEqual(
        new Set([saved.body.receipt.id]),
      );
      expect(rows.every((row) => row.reason === 'Received')).toBe(true);

      const receipts = await get(cookie, '/admin/inventory/receipts').expect(
        200,
      );
      expect(receipts.body.items).toHaveLength(1);
      expect(receipts.body.items[0]).toMatchObject({
        receiptNumber: saved.body.receipt.receiptNumber,
        note: 'Invoice 77',
        unitCount: 9,
        staffName: 'Sara Bekele',
      });
    });

    it('saves nothing when one line is wrong', async () => {
      const cookie = await staff();
      const good = await addProduct();
      const parent = await addProduct();
      await addVariant(parent);

      await restock(cookie, {
        items: [
          { productId: good, quantity: 5 },
          { productId: randomUUID(), quantity: 1 },
        ],
      }).expect(404);
      // The product has variants, so the units must go to one of them.
      await restock(cookie, {
        items: [
          { productId: good, quantity: 5 },
          { productId: parent, quantity: 1 },
        ],
      }).expect(409);

      expect(await stockOf(good)).toBe(2);
      expect(await ctx.db.select().from(stockMovements)).toHaveLength(0);
      expect(await ctx.db.select().from(stockReceipts)).toHaveLength(0);
    });

    it('refuses zero, negative, fractional and repeated lines', async () => {
      const cookie = await staff();
      const productId = await addProduct();
      for (const quantity of [0, -3, 1.5, 100_001]) {
        await restock(cookie, { items: [{ productId, quantity }] }).expect(400);
      }
      await restock(cookie, { items: [] }).expect(400);
      await restock(cookie, {
        items: [
          { productId, quantity: 1 },
          { productId, quantity: 2 },
        ],
      }).expect(400);
      expect(await stockOf(productId)).toBe(2);
    });

    it('adds the units once when the same form is sent again', async () => {
      const cookie = await staff();
      const productId = await addProduct();
      const body = {
        requestId: randomUUID(),
        items: [{ productId, quantity: 5 }],
      };
      const answers = await Promise.all([
        restock(cookie, body),
        restock(cookie, body),
        restock(cookie, body),
      ]);
      const later = await restock(cookie, body);

      expect([...answers, later].map((answer) => answer.status)).toEqual([
        201, 201, 201, 201,
      ]);
      expect(
        [...answers, later].filter((answer) => !answer.body.repeated),
      ).toHaveLength(1);
      expect(
        new Set([...answers, later].map((answer) => answer.body.receipt.id)),
      ).toHaveProperty('size', 1);
      expect(await stockOf(productId)).toBe(7);
    });

    it('keeps every unit when several staff add at the same time', async () => {
      const cookie = await staff();
      const first = await addProduct({ stockQty: 0 });
      const second = await addProduct({ stockQty: 0 });
      // Opposite order on purpose: this must not deadlock.
      const answers = await Promise.all(
        Array.from({ length: 8 }, (_, index) =>
          restock(cookie, {
            items: (index % 2 ? [first, second] : [second, first]).map(
              (productId) => ({ productId, quantity: 3 }),
            ),
          }),
        ),
      );
      expect(answers.map((answer) => answer.status)).toEqual(
        Array(8).fill(201),
      );
      expect(await stockOf(first)).toBe(24);
      expect(await stockOf(second)).toBe(24);
    });
  });

  describe('product history', () => {
    async function sellOne(productId: string, admin: string) {
      const [zone] = await ctx.db
        .insert(deliveryZones)
        .values({
          name: `Bole ${randomUUID().slice(0, 4)}`,
          region: 'Addis Ababa',
          feeEtb: '250.00',
          estimatedDays: 1,
          codAllowed: true,
        })
        .returning();
      const registered = await ctx.http
        .post('/auth/register')
        .set('Origin', ORIGIN)
        .send({
          fullName: 'Hana Tesfaye',
          email: `shopper.${randomUUID()}@gibe.et`,
          password: 'super-secure-password',
        })
        .expect(201);
      const shopper = Object.values(
        extractCookies(registered.headers['set-cookie']),
      )
        .map((item) => item.raw.split(';')[0])
        .join('; ');
      await post(shopper, '/cart/items', { productId, quantity: 1 }).expect(
        201,
      );
      const placed = await post(shopper, '/checkout', {
        name: 'Hana Tesfaye',
        phone: '0911234567',
        zoneId: zone!.id,
        address: 'Bole Atlas',
        paymentTiming: 'post',
      }).set('Idempotency-Key', randomUUID());
      expect(placed.status, JSON.stringify(placed.body)).toBe(201);
      const orderNumber = placed.body.orderNumber as string;
      await post(admin, `/admin/orders/${orderNumber}/confirm`).expect(201);
      return orderNumber;
    }

    it('shows who added, who bought, when and how many', async () => {
      const admin = await staff();
      const productId = await addProduct({ stockQty: 2 });
      const saved = await restock(admin, {
        note: 'Invoice 77',
        items: [{ productId, quantity: 5 }],
      }).expect(201);
      const orderNumber = await sellOne(productId, admin);

      const path = `/admin/inventory/products/${productId}/history`;
      const history = await get(admin, path).expect(200);
      expect(history.body.summary).toMatchObject({
        inStock: 6,
        added: 5,
        sold: 1,
      });
      expect(history.body.counts).toEqual({
        all: 2,
        added: 1,
        sold: 1,
        other: 0,
      });
      expect(history.body.items[0]).toMatchObject({
        reason: 'Order',
        delta: -1,
        after: 6,
        orderNumber,
        customerName: 'Hana Tesfaye',
      });
      expect(history.body.items[1]).toMatchObject({
        reason: 'Received',
        delta: 5,
        after: 7,
        staffName: 'Sara Bekele',
        note: 'Invoice 77',
        receiptNumber: saved.body.receipt.receiptNumber,
      });
      expect(Date.parse(history.body.items[1].at)).not.toBeNaN();

      const added = await get(admin, `${path}?type=added`).expect(200);
      expect(added.body.total).toBe(1);
      expect(added.body.items).toHaveLength(1);

      // Catalog staff cannot read orders, so they do not see who bought.
      const catalog = await staff('CATALOG', 'Abel');
      const limited = await get(catalog, `${path}?type=sold`).expect(200);
      expect(limited.body.items[0].orderNumber).toBe(orderNumber);
      expect(limited.body.items[0].customerName).toBe('');
    });

    it('answers 404 for an unknown product', async () => {
      await get(
        await staff(),
        `/admin/inventory/products/${randomUUID()}/history`,
      ).expect(404);
    });

    it('archives a restocked product instead of deleting its history', async () => {
      const admin = await staff();
      const productId = await addProduct();
      await restock(admin, { items: [{ productId, quantity: 5 }] }).expect(201);
      await ctx.http
        .delete(`/admin/products/${productId}`)
        .set('Origin', ORIGIN)
        .set('Cookie', admin)
        .expect((res) => expect(res.status).toBeLessThan(300));
      const [row] = await ctx.db
        .select({ status: products.status })
        .from(products)
        .where(eq(products.id, productId));
      expect(row?.status).toBe('archived');
      expect(await ctx.db.select().from(stockMovements)).toHaveLength(1);
    });
  });

  it('lets only staff who may adjust stock add it', async () => {
    const productId = await addProduct();
    const items = [{ productId, quantity: 5 }];
    await restock(await staff('CATALOG'), { items }).expect(201);
    await restock(await staff('FINANCE'), { items }).expect(403);
    await ctx.http
      .post('/admin/inventory/receipts')
      .set('Origin', ORIGIN)
      .send({ requestId: randomUUID(), items })
      .expect(401);
    expect(await stockOf(productId)).toBe(7);
  });
});
