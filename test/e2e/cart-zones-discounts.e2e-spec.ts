import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { GUEST_CART_COOKIE } from '../../src/common/http/cookies.js';
import {
  deliveryZones,
  discountCodes,
} from '../../src/database/schema/index.js';
import { createTestApp, type TestAppContext } from './create-test-app.js';
import {
  createStaffUser,
  extractCookies,
  firstCookiePair,
  seedAccessControl,
} from './factories.js';

const ORIGIN = 'http://localhost:3001';

/** 1×1 PNG */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

describe('Cart, zones and discount preview (e2e)', () => {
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

  async function staffCookie(): Promise<string> {
    await createStaffUser(ctx.db, ctx.env, {
      email: 'admin@gibe.et',
      password: 'admin-password-1234',
      role: 'SUPER_ADMIN',
    });
    const loginRes = await ctx.http
      .post('/admin/auth/login')
      .set('Origin', ORIGIN)
      .send({ email: 'admin@gibe.et', password: 'admin-password-1234' })
      .expect(200);
    return firstCookiePair(loginRes.headers['set-cookie']);
  }

  async function uploadProductImage(cookie: string) {
    const started = await ctx.http
      .post('/admin/media/uploads')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({
        kind: 'product',
        mimeType: 'image/png',
        byteSize: PNG.byteLength,
      })
      .expect(201);
    const put = await fetch(started.body.uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'image/png' },
      body: PNG,
    });
    expect(put.ok).toBe(true);
    const confirmed = await ctx.http
      .post(`/admin/media/${started.body.id}/confirm`)
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .expect(201);
    return confirmed.body.id as string;
  }

  async function publishProduct(
    cookie: string,
    input: {
      name: string;
      sku: string;
      brandId: string;
      categoryId: string;
      priceEtb: string;
      stockQty?: number;
    },
  ) {
    const created = await ctx.http
      .post('/admin/products')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({
        name: input.name,
        sku: input.sku,
        brandId: input.brandId,
        categoryId: input.categoryId,
        priceEtb: input.priceEtb,
        stockQty: input.stockQty ?? 4,
        status: 'draft',
      })
      .expect(201);
    const mediaId = await uploadProductImage(cookie);
    const published = await ctx.http
      .patch(`/admin/products/${created.body.product.id}`)
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ status: 'active', images: [{ mediaId }] })
      .expect(200);
    return published.body.product as { id: string; slug: string; name: string };
  }

  async function catalogFixture(stockQty = 4) {
    const cookie = await staffCookie();
    const brand = await ctx.http
      .post('/admin/brands')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ name: 'Dell' })
      .expect(201);
    const category = await ctx.http
      .post('/admin/categories')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ name: 'Laptops', slug: 'laptops' })
      .expect(201);
    const product = await publishProduct(cookie, {
      name: 'Latitude 5440',
      sku: 'LAT-5440',
      brandId: brand.body.brand.id,
      categoryId: category.body.category.id,
      priceEtb: '45000.00',
      stockQty,
    });
    return { cookie, brandId: brand.body.brand.id as string, product };
  }

  function cookiePairs(
    setCookieHeader: string | string[] | undefined,
    previous = '',
  ): string {
    const next = extractCookies(setCookieHeader);
    const jar = new Map<string, string>();
    for (const part of previous.split(';').map((item) => item.trim()).filter(Boolean)) {
      const eqAt = part.indexOf('=');
      if (eqAt > 0) jar.set(part.slice(0, eqAt), part);
    }
    for (const [name, cookie] of Object.entries(next)) {
      if (cookie.attributes.toLowerCase().includes('max-age=0')) {
        jar.delete(name);
      } else {
        jar.set(name, cookie.raw.split(';')[0]!);
      }
    }
    return [...jar.values()].join('; ');
  }

  async function shopperCookie(email: string) {
    const registered = await ctx.http
      .post('/auth/register')
      .set('Origin', ORIGIN)
      .send({
        fullName: 'Cart Shopper',
        email,
        password: 'super-secure-password',
      })
      .expect(201);
    return cookiePairs(registered.headers['set-cookie']);
  }

  it('refuses a guest cart and keeps a signed-in cart across reload, quantity change and remove', async () => {
    const { product } = await catalogFixture();
    await ctx.http.get('/cart').expect(401);
    await ctx.http
      .post('/cart/items')
      .set('Origin', ORIGIN)
      .send({ productId: product.id, quantity: 1 })
      .expect(401);

    const shopper = await shopperCookie('cart.reload@gibe.et');
    const empty = await ctx.http.get('/cart').set('Cookie', shopper).expect(200);
    expect(empty.body.items).toEqual([]);
    expect(extractCookies(empty.headers['set-cookie'])[GUEST_CART_COOKIE]).toBeUndefined();

    const added = await ctx.http
      .post('/cart/items')
      .set('Origin', ORIGIN)
      .set('Cookie', shopper)
      .send({ productId: product.id, quantity: 1 })
      .expect(201);
    expect(added.body.items).toHaveLength(1);
    expect(added.body.items[0]).toMatchObject({
      productId: product.id,
      quantity: 1,
      unitPriceEtb: '45000.00',
      name: 'Latitude 5440',
    });
    expect(added.body.items[0]).not.toHaveProperty('costEtb');
    const signedCookie = cookiePairs(added.headers['set-cookie'], shopper);

    const reloaded = await ctx.http
      .get('/cart')
      .set('Cookie', signedCookie)
      .expect(200);
    expect(reloaded.body.items[0].quantity).toBe(1);

    const lineId = reloaded.body.items[0].id as string;
    const patched = await ctx.http
      .patch(`/cart/items/${lineId}`)
      .set('Origin', ORIGIN)
      .set('Cookie', signedCookie)
      .send({ quantity: 2 })
      .expect(200);
    expect(patched.body.items[0].quantity).toBe(2);

    const removed = await ctx.http
      .delete(`/cart/items/${lineId}`)
      .set('Origin', ORIGIN)
      .set('Cookie', signedCookie)
      .expect(200);
    expect(removed.body.items).toEqual([]);
  });

  it('keeps a signed-in cart after login', async () => {
    const { product } = await catalogFixture();
    const afterLogin = await shopperCookie('cart.shopper@gibe.et');
    expect(afterLogin).toContain('gibe_customer_session=');

    const added = await ctx.http
      .post('/cart/items')
      .set('Origin', ORIGIN)
      .set('Cookie', afterLogin)
      .send({ productId: product.id, quantity: 1 })
      .expect(201);
    expect(added.body.items).toHaveLength(1);
    expect(added.body.items[0].quantity).toBe(1);

    const again = await ctx.http
      .post('/cart/items')
      .set('Origin', ORIGIN)
      .set('Cookie', afterLogin)
      .send({ productId: product.id, quantity: 1 })
      .expect(201);
    expect(again.body.items[0].quantity).toBe(2);

    const persisted = await ctx.http
      .get('/cart')
      .set('Cookie', afterLogin)
      .expect(200);
    expect(persisted.body.items[0].quantity).toBe(2);
  });

  it('rejects hidden products and over-stock adds', async () => {
    const { cookie, product } = await catalogFixture(2);
    const shopper = await shopperCookie('cart.stock@gibe.et');
    await ctx.http
      .patch(`/admin/products/${product.id}`)
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ status: 'hidden' })
      .expect(200);

    const hidden = await ctx.http
      .post('/cart/items')
      .set('Origin', ORIGIN)
      .set('Cookie', shopper)
      .send({ productId: product.id, quantity: 1 })
      .expect(404);
    expect(hidden.body.error.code).toBe('NOT_FOUND');

    await ctx.http
      .patch(`/admin/products/${product.id}`)
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ status: 'active' })
      .expect(200);

    const over = await ctx.http
      .post('/cart/items')
      .set('Origin', ORIGIN)
      .set('Cookie', shopper)
      .send({ productId: product.id, quantity: 3 })
      .expect(409);
    expect(over.body.error.code).toBe('STOCK_UNAVAILABLE');
  });

  it('lists only active delivery zones', async () => {
    await ctx.db.insert(deliveryZones).values([
      {
        name: 'Bole',
        region: 'Addis Ababa',
        feeEtb: '250.00',
        estimatedDays: 1,
        active: true,
        sortOrder: 1,
      },
      {
        name: 'Hidden desk',
        region: 'Addis Ababa',
        feeEtb: '0.00',
        estimatedDays: 0,
        isPickup: true,
        active: false,
        sortOrder: 2,
      },
    ]);

    const listed = await ctx.http.get('/delivery-zones').expect(200);
    expect(listed.body.items).toHaveLength(1);
    expect(listed.body.items[0]).toMatchObject({
      name: 'Bole',
      feeEtb: '250.00',
      active: true,
    });
  });

  it('previews a valid code and returns the checkout rejection reasons', async () => {
    const { product } = await catalogFixture();
    await ctx.db.insert(discountCodes).values([
      {
        code: 'WELCOME5',
        kind: 'percent',
        value: '5.00',
        minOrderEtb: '5000.00',
        usageLimit: 200,
        usedCount: 18,
        startsOn: '2026-12-01',
        endsOn: '2026-12-31',
        active: true,
      },
      {
        code: 'SOON10',
        kind: 'percent',
        value: '10.00',
        minOrderEtb: '0.00',
        startsOn: '2027-01-01',
        active: true,
      },
      {
        code: 'OLD10',
        kind: 'percent',
        value: '10.00',
        minOrderEtb: '0.00',
        endsOn: '2026-01-01',
        active: true,
      },
      {
        code: 'USEDUP',
        kind: 'fixed',
        value: '100.00',
        minOrderEtb: '0.00',
        usageLimit: 1,
        usedCount: 1,
        active: true,
      },
      {
        code: 'BIGMIN',
        kind: 'fixed',
        value: '100.00',
        minOrderEtb: '90000.00',
        active: true,
      },
      {
        code: 'OFFCODE',
        kind: 'percent',
        value: '5.00',
        minOrderEtb: '0.00',
        active: false,
      },
    ]);

    const shopper = await shopperCookie('cart.discount@gibe.et');
    const added = await ctx.http
      .post('/cart/items')
      .set('Origin', ORIGIN)
      .set('Cookie', shopper)
      .send({ productId: product.id, quantity: 1 })
      .expect(201);
    const guestCookie = cookiePairs(added.headers['set-cookie'], shopper);

    const ok = await ctx.http
      .post('/discounts/preview')
      .set('Origin', ORIGIN)
      .set('Cookie', guestCookie)
      .send({ code: 'welcome5' })
      .expect(200);
    expect(ok.body).toMatchObject({ code: 'WELCOME5', amountEtb: '2250.00' });

    const [row] = await ctx.db
      .select({ usedCount: discountCodes.usedCount })
      .from(discountCodes)
      .where(eq(discountCodes.code, 'WELCOME5'));
    expect(row?.usedCount).toBe(18);

    const cases = [
      ['OFFCODE', 'This code is not available'],
      ['MISSING', 'This code is not available'],
      ['SOON10', 'This code is not active yet'],
      ['OLD10', 'This code has ended'],
      ['USEDUP', 'This code has been used up'],
      ['BIGMIN', 'Minimum order is 90,000 ETB'],
    ] as const;
    for (const [code, message] of cases) {
      const failed = await ctx.http
        .post('/discounts/preview')
        .set('Origin', ORIGIN)
        .set('Cookie', guestCookie)
        .send({ code })
        .expect(400);
      expect(failed.body.error.message).toBe(message);
    }
  });
});
