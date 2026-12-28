import { createHmac, randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  deliveryZones,
  discountCodes,
  orders,
  payments,
  products,
  stockReservations,
} from '../../src/database/schema/index.js';
import { ReservationExpiryService } from '../../src/modules/inventory/reservation-expiry.service.js';
import { createTestApp, type TestAppContext } from './create-test-app.js';
import {
  createStaffUser,
  extractCookies,
  firstCookiePair,
  seedAccessControl,
} from './factories.js';

const ORIGIN = 'http://localhost:3001';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

describe('Checkout, stock and Chapa (e2e)', () => {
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

  async function catalogFixture(stockQty = 4, priceEtb = '45000.00') {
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
      priceEtb,
      stockQty,
    });
    const [zone] = await ctx.db
      .insert(deliveryZones)
      .values({
        name: 'Bole',
        region: 'Addis Ababa',
        feeEtb: '250.00',
        estimatedDays: 1,
        active: true,
        sortOrder: 1,
      })
      .returning();
    return { cookie, product, zone: zone! };
  }

  function cookiePairs(
    setCookieHeader: string | string[] | undefined,
    previous = '',
  ): string {
    const next = extractCookies(setCookieHeader);
    const jar = new Map<string, string>();
    for (const part of previous
      .split(';')
      .map((item) => item.trim())
      .filter(Boolean)) {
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

  async function guestWithItem(productId: string, quantity = 1) {
    const registered = await ctx.http
      .post('/auth/register')
      .set('Origin', ORIGIN)
      .send({
        fullName: 'Checkout Shopper',
        email: `checkout.${randomUUID()}@gibe.et`,
        password: 'super-secure-password',
      })
      .expect(201);
    const session = cookiePairs(registered.headers['set-cookie']);
    const added = await ctx.http
      .post('/cart/items')
      .set('Origin', ORIGIN)
      .set('Cookie', session)
      .send({ productId, quantity })
      .expect(201);
    return {
      cookie: cookiePairs(added.headers['set-cookie'], session),
      cart: added.body as {
        items: Array<{
          productId: string;
          quantity: number;
          unitPriceEtb: string;
        }>;
        subtotalEtb: string;
      },
    };
  }

  function checkoutBody(
    zoneId: string,
    extras: Record<string, unknown> = {},
  ) {
    return {
      name: 'Abebe Kebede',
      phone: '0911234567',
      zoneId,
      address: 'Bole Atlas',
      paymentMethod: 'CHAPA',
      ...extras,
    };
  }

  async function placeCheckout(
    cookie: string,
    zoneId: string,
    extras: Record<string, unknown> = {},
    key = randomUUID(),
  ) {
    return ctx.http
      .post('/checkout')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .set('Idempotency-Key', key)
      .send(checkoutBody(zoneId, extras));
  }

  function signWebhook(raw: string) {
    return createHmac('sha256', ctx.env.CHAPA_WEBHOOK_SECRET ?? '')
      .update(raw)
      .digest('hex');
  }

  it('places a signed-in order, reserves stock, and empties the cart', async () => {
    const { product, zone } = await catalogFixture();
    const guest = await guestWithItem(product.id);
    const placed = await placeCheckout(guest.cookie, zone.id, {
      expectedItems: guest.cart.items.map((item) => ({
        productId: item.productId,
        quantity: item.quantity,
        unitPriceEtb: item.unitPriceEtb,
      })),
    });
    expect(placed.status).toBe(201);
    expect(placed.body.orderNumber).toMatch(/^GIBE-\d{4}-\d+$/);
    expect(placed.body.txRef).toBeTruthy();
    expect(placed.body.checkoutUrl).toContain('localPay=1');
    expect(placed.body.totalEtb).toBe('45250.00');
    expect(placed.body.paymentStatus).toBe('pending');

    const cart = await ctx.http
      .get('/cart')
      .set('Cookie', guest.cookie)
      .expect(200);
    expect(cart.body.items).toHaveLength(0);

    const [productRow] = await ctx.db
      .select()
      .from(products)
      .where(eq(products.id, product.id));
    expect(productRow?.reservedQty).toBe(1);
    expect(productRow?.stockQty).toBe(4);

    const holds = await ctx.db.select().from(stockReservations);
    expect(holds).toHaveLength(1);
    expect(holds[0]?.status).toBe('held');
  });

  it('lets only one of two parallel checkouts buy the last unit', async () => {
    const { product, zone } = await catalogFixture(1);
    const first = await guestWithItem(product.id);
    const second = await guestWithItem(product.id);

    const [left, right] = await Promise.all([
      placeCheckout(first.cookie, zone.id, { phone: '0911234567' }),
      placeCheckout(second.cookie, zone.id, { phone: '0911987654' }),
    ]);
    const statuses = [left.status, right.status].sort();
    expect(statuses).toEqual([201, 409]);
    const failed = left.status === 409 ? left : right;
    expect(failed.body.error.code).toBe('STOCK_UNAVAILABLE');

    const [productRow] = await ctx.db
      .select()
      .from(products)
      .where(eq(products.id, product.id));
    expect(productRow?.reservedQty).toBe(1);
    expect(await ctx.db.select().from(orders)).toHaveLength(1);
  });

  it('does not deduct stock twice for a duplicate webhook', async () => {
    const { product, zone } = await catalogFixture();
    const guest = await guestWithItem(product.id);
    const placed = await placeCheckout(guest.cookie, zone.id);
    expect(placed.status).toBe(201);

    const payload = {
      event: 'charge.success',
      tx_ref: placed.body.txRef,
      reference: 'LOCALREF1',
      amount: placed.body.totalEtb,
      currency: 'ETB',
      status: 'success',
    };
    const raw = JSON.stringify(payload);
    const signature = signWebhook(raw);

    await ctx.http
      .post(`/orders/${placed.body.orderNumber}/local-pay`)
      .set('Origin', ORIGIN)
      .send({ txRef: placed.body.txRef })
      .expect(201);

    const first = await ctx.http
      .post('/webhooks/chapa')
      .set('Content-Type', 'application/json')
      .set('chapa-signature', signature)
      .send(raw)
      .expect(200);
    const second = await ctx.http
      .post('/webhooks/chapa')
      .set('Content-Type', 'application/json')
      .set('chapa-signature', signature)
      .send(raw)
      .expect(200);
    expect(first.body.ok).toBe(true);
    expect(second.body.ok).toBe(true);

    const [productRow] = await ctx.db
      .select()
      .from(products)
      .where(eq(products.id, product.id));
    expect(productRow?.stockQty).toBe(3);
    expect(productRow?.reservedQty).toBe(0);

    const receipt = await ctx.http
      .get(`/orders/${placed.body.orderNumber}/payment`)
      .expect(200);
    expect(receipt.body.paymentStatus).toBe('success');
    expect(receipt.body.tx_ref).toBe(placed.body.txRef);
    expect(receipt.body).not.toHaveProperty('rawPayload');

    const byTx = await ctx.http
      .get(`/orders/tx/${placed.body.txRef}/payment`)
      .expect(200);
    expect(byTx.body.orderNumber).toBe(placed.body.orderNumber);
    expect(byTx.body.paymentStatus).toBe('success');
  });

  it('does not mark paid when amount or tx_ref does not match', async () => {
    const { product, zone } = await catalogFixture();
    const guest = await guestWithItem(product.id);
    const placed = await placeCheckout(guest.cookie, zone.id);
    expect(placed.status).toBe(201);

    const key = `chapa:local:${placed.body.txRef}`;
    const stored = JSON.parse((await ctx.redis.get(key)) ?? '{}') as Record<
      string,
      unknown
    >;
    stored.amountEtb = '1.00';
    stored.paid = true;
    await ctx.redis.set(key, JSON.stringify(stored));

    const mismatch = await ctx.http
      .get(`/orders/${placed.body.orderNumber}/payment`)
      .expect(200);
    expect(mismatch.body.paymentStatus).toBe('pending');

    stored.amountEtb = placed.body.totalEtb;
    stored.forceTxRef = 'other-tx';
    stored.paid = true;
    await ctx.redis.set(key, JSON.stringify(stored));
    const txMismatch = await ctx.http
      .get(`/orders/${placed.body.orderNumber}/payment`)
      .expect(200);
    expect(txMismatch.body.paymentStatus).toBe('pending');

    const [productRow] = await ctx.db
      .select()
      .from(products)
      .where(eq(products.id, product.id));
    expect(productRow?.stockQty).toBe(4);
    expect(productRow?.reservedQty).toBe(1);
  });

  it('releases reserved qty on unpaid expiry without changing stock', async () => {
    const { product, zone } = await catalogFixture();
    const guest = await guestWithItem(product.id);
    const placed = await placeCheckout(guest.cookie, zone.id);
    expect(placed.status).toBe(201);

    await ctx.db
      .update(stockReservations)
      .set({ expiresAt: new Date(Date.now() - 60_000) });
    const expiry = ctx.app.get(ReservationExpiryService);
    await expiry.sweep();

    const [productRow] = await ctx.db
      .select()
      .from(products)
      .where(eq(products.id, product.id));
    expect(productRow?.stockQty).toBe(4);
    expect(productRow?.reservedQty).toBe(0);

    const [hold] = await ctx.db.select().from(stockReservations);
    expect(hold?.status).toBe('released');

    const [payment] = await ctx.db
      .select()
      .from(payments)
      .where(eq(payments.txRef, placed.body.txRef));
    expect(payment?.status).toBe('failed');

    const [order] = await ctx.db.select().from(orders);
    expect(order?.stage).toBe('cancelled');
    expect(order?.cancelReason).toBe('Payment time ended');
  });

  it('keeps discount used_count unchanged until payment succeeds', async () => {
    const { product, zone } = await catalogFixture();
    await ctx.db.insert(discountCodes).values({
      code: 'WELCOME5',
      kind: 'percent',
      value: '5.00',
      minOrderEtb: '5000.00',
      usageLimit: 200,
      usedCount: 18,
      startsOn: '2026-12-01',
      endsOn: '2026-12-31',
      active: true,
    });
    const guest = await guestWithItem(product.id);
    const placed = await placeCheckout(guest.cookie, zone.id, {
      discountCode: 'WELCOME5',
    });
    expect(placed.status, JSON.stringify(placed.body)).toBe(201);
    expect(placed.body.totalEtb).toBe('43000.00');

    const [before] = await ctx.db
      .select()
      .from(discountCodes)
      .where(eq(discountCodes.code, 'WELCOME5'));
    expect(before?.usedCount).toBe(18);

    await ctx.http
      .post(`/orders/${placed.body.orderNumber}/local-pay`)
      .set('Origin', ORIGIN)
      .send({ txRef: placed.body.txRef })
      .expect(201);

    const [after] = await ctx.db
      .select()
      .from(discountCodes)
      .where(eq(discountCodes.code, 'WELCOME5'));
    expect(after?.usedCount).toBe(19);
  });

  it('returns PRICE_CHANGED and the new prices', async () => {
    const { cookie, product, zone } = await catalogFixture();
    const guest = await guestWithItem(product.id);
    await ctx.http
      .patch(`/admin/products/${product.id}`)
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ priceEtb: '47000.00' })
      .expect(200);

    const changed = await placeCheckout(guest.cookie, zone.id, {
      expectedItems: [
        {
          productId: product.id,
          quantity: 1,
          unitPriceEtb: '45000.00',
        },
      ],
    });
    expect(changed.status, JSON.stringify(changed.body)).toBe(409);
    expect(changed.body.error.code).toBe('PRICE_CHANGED');
    expect(changed.body.error.details.cart.items[0].unitPriceEtb).toBe(
      '47000.00',
    );
  });

  it('rejects a webhook with an invalid HMAC and leaves stock held', async () => {
    const { product, zone } = await catalogFixture();
    const guest = await guestWithItem(product.id);
    const placed = await placeCheckout(guest.cookie, zone.id);
    expect(placed.status).toBe(201);

    const payload = {
      event: 'charge.success',
      tx_ref: placed.body.txRef,
      reference: 'LOCALREF-BAD',
      amount: placed.body.totalEtb,
      currency: 'ETB',
      status: 'success',
    };
    const rejected = await ctx.http
      .post('/webhooks/chapa')
      .set('Content-Type', 'application/json')
      .set('chapa-signature', '00'.repeat(32))
      .send(JSON.stringify(payload));
    expect(rejected.status).toBe(403);
    expect(rejected.body.error.code).toBe('FORBIDDEN');

    const [productRow] = await ctx.db
      .select()
      .from(products)
      .where(eq(products.id, product.id));
    expect(productRow?.stockQty).toBe(4);
    expect(productRow?.reservedQty).toBe(1);

    const receipt = await ctx.http
      .get(`/orders/${placed.body.orderNumber}/payment`)
      .expect(200);
    expect(receipt.body.paymentStatus).toBe('pending');
  });
});
