import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  deliveryZones,
  orderItems,
  products,
  shipments,
} from '../../src/database/schema/index.js';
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

describe('Order operations (e2e)', () => {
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

  async function staffCookie(
    role: 'SUPER_ADMIN' | 'DISPATCH' | 'FINANCE' | 'CATALOG' = 'SUPER_ADMIN',
    email = 'admin@gibe.et',
  ): Promise<string> {
    await createStaffUser(ctx.db, ctx.env, {
      email,
      password: 'admin-password-1234',
      role,
    });
    const loginRes = await ctx.http
      .post('/admin/auth/login')
      .set('Origin', ORIGIN)
      .send({ email, password: 'admin-password-1234' })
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
    const created = await ctx.http
      .post('/admin/products')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({
        name: 'Latitude 5440',
        sku: 'LAT-5440',
        brandId: brand.body.brand.id,
        categoryId: category.body.category.id,
        priceEtb: '45000.00',
        stockQty,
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
    return {
      cookie,
      product: published.body.product as { id: string },
      zone: zone!,
    };
  }

  async function paidGuestOrder(productId: string, zoneId: string) {
    const registered = await ctx.http
      .post('/auth/register')
      .set('Origin', ORIGIN)
      .send({
        fullName: 'Order Shopper',
        email: `orders.${randomUUID()}@gibe.et`,
        password: 'super-secure-password',
      })
      .expect(201);
    const session = cookiePairs(registered.headers['set-cookie']);
    const added = await ctx.http
      .post('/cart/items')
      .set('Origin', ORIGIN)
      .set('Cookie', session)
      .send({ productId, quantity: 1 })
      .expect(201);
    const cookie = cookiePairs(added.headers['set-cookie'], session);
    const placed = await ctx.http
      .post('/checkout')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .set('Idempotency-Key', randomUUID())
      .send({
        name: 'Abebe Kebede',
        phone: '0911234567',
        zoneId,
        address: 'Bole Atlas',
        paymentMethod: 'CHAPA',
      })
      .expect(201);
    await ctx.http
      .post(`/orders/${placed.body.orderNumber}/local-pay`)
      .set('Origin', ORIGIN)
      .send({ txRef: placed.body.txRef })
      .expect(201);
    return {
      ...(placed.body as { orderNumber: string; txRef: string }),
      cookie,
    };
  }

  it('tracks a paid order only with the matching phone', async () => {
    const { product, zone } = await catalogFixture();
    const placed = await paidGuestOrder(product.id, zone.id);

    await ctx.http
      .get('/orders/lookup')
      .query({ orderNumber: placed.orderNumber, phone: '0911234567' })
      .expect(401);

    const found = await ctx.http
      .get('/orders/lookup')
      .set('Cookie', placed.cookie)
      .query({ orderNumber: placed.orderNumber, phone: '0911234567' })
      .expect(200);
    expect(found.body.orderNumber).toBe(placed.orderNumber);
    expect(found.body.events.some((event: { type: string }) => event.type === 'note')).toBe(
      false,
    );

    await ctx.http
      .get('/orders/lookup')
      .set('Cookie', placed.cookie)
      .query({ orderNumber: placed.orderNumber, phone: '0911987654' })
      .expect(404);

    await ctx.http.get(`/orders/${placed.orderNumber}`).expect(401);
    const owned = await ctx.http
      .get(`/orders/${placed.orderNumber}`)
      .set('Cookie', placed.cookie)
      .expect(200);
    expect(owned.body.orderNumber).toBe(placed.orderNumber);
  });

  it('lets a signed-in customer read their own history', async () => {
    const { product, zone } = await catalogFixture();
    const registered = await ctx.http
      .post('/auth/register')
      .set('Origin', ORIGIN)
      .send({
        fullName: 'History Shopper',
        email: 'history.shopper@gibe.et',
        password: 'super-secure-password',
      })
      .expect(201);
    const customerCookie = cookiePairs(registered.headers['set-cookie']);
    const added = await ctx.http
      .post('/cart/items')
      .set('Origin', ORIGIN)
      .set('Cookie', customerCookie)
      .send({ productId: product.id, quantity: 1 })
      .expect(201);
    const cartCookie = cookiePairs(added.headers['set-cookie'], customerCookie);
    const placed = await ctx.http
      .post('/checkout')
      .set('Origin', ORIGIN)
      .set('Cookie', cartCookie)
      .set('Idempotency-Key', randomUUID())
      .send({
        name: 'History Shopper',
        phone: '0911234567',
        zoneId: zone.id,
        address: 'Bole Atlas',
        paymentMethod: 'CHAPA',
      })
      .expect(201);
    const unpaid = await ctx.http
      .get('/me/orders')
      .set('Cookie', cartCookie)
      .expect(200);
    expect(unpaid.body.items).toHaveLength(1);
    expect(unpaid.body.items[0].orderNumber).toBe(placed.body.orderNumber);
    expect(unpaid.body.items[0].paymentStatus).toBe('pending');

    const unpaidDetail = await ctx.http
      .get(`/me/orders/${placed.body.orderNumber}`)
      .set('Cookie', cartCookie)
      .expect(200);
    expect(unpaidDetail.body.stage).toBe('new');

    await ctx.http
      .post(`/orders/${placed.body.orderNumber}/local-pay`)
      .set('Origin', ORIGIN)
      .send({ txRef: placed.body.txRef })
      .expect(201);

    const history = await ctx.http
      .get('/me/orders')
      .set('Cookie', cartCookie)
      .expect(200);
    expect(history.body.items).toHaveLength(1);
    expect(history.body.items[0].orderNumber).toBe(placed.body.orderNumber);
    expect(history.body.items[0].paymentStatus).toBe('success');

    const other = await ctx.http
      .post('/auth/register')
      .set('Origin', ORIGIN)
      .send({
        fullName: 'Other Shopper',
        email: 'other.shopper@gibe.et',
        password: 'super-secure-password',
      })
      .expect(201);
    await ctx.http
      .get(`/me/orders/${placed.body.orderNumber}`)
      .set('Cookie', cookiePairs(other.headers['set-cookie']))
      .expect(404);
  });

  it('confirms without deducting stock again and rejects a second confirm', async () => {
    const { cookie, product, zone } = await catalogFixture();
    const placed = await paidGuestOrder(product.id, zone.id);
    const [before] = await ctx.db
      .select()
      .from(products)
      .where(eq(products.id, product.id));
    expect(before?.stockQty).toBe(3);

    const confirmed = await ctx.http
      .post(`/admin/orders/${placed.orderNumber}/confirm`)
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .expect(201);
    expect(confirmed.body.stage).toBe('confirmed');

    const [after] = await ctx.db
      .select()
      .from(products)
      .where(eq(products.id, product.id));
    expect(after?.stockQty).toBe(3);
    const [line] = await ctx.db.select().from(orderItems);
    expect(line?.stockTaken).toBe(1);

    const again = await ctx.http
      .post(`/admin/orders/${placed.orderNumber}/confirm`)
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .expect(409);
    expect(again.body.error.code).toBe('ORDER_STAGE_INVALID');
  });

  it('cancels a paid order, restocks, and opens one refund', async () => {
    const { cookie, product, zone } = await catalogFixture();
    const placed = await paidGuestOrder(product.id, zone.id);
    await ctx.http
      .post(`/admin/orders/${placed.orderNumber}/confirm`)
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .expect(201);

    const cancelled = await ctx.http
      .post(`/admin/orders/${placed.orderNumber}/cancel`)
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ reason: 'Customer changed their mind' })
      .expect(201);
    expect(cancelled.body.stage).toBe('cancelled');
    expect(cancelled.body.refund.status).toBe('requested');

    const [productRow] = await ctx.db
      .select()
      .from(products)
      .where(eq(products.id, product.id));
    expect(productRow?.stockQty).toBe(4);

    const refunds = await ctx.http
      .get('/admin/refunds')
      .set('Cookie', cookie)
      .expect(200);
    expect(refunds.body.items).toHaveLength(1);
  });

  it('refuses dispatch to an inactive courier and keeps failed shipment history', async () => {
    const { cookie, product, zone } = await catalogFixture();
    const placed = await paidGuestOrder(product.id, zone.id);
    await ctx.http
      .post(`/admin/orders/${placed.orderNumber}/confirm`)
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .expect(201);
    await ctx.http
      .post('/admin/orders/pack')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ orderNumbers: [placed.orderNumber] })
      .expect(201);

    const created = await ctx.http
      .post('/admin/couriers')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({
        name: 'Night Rider',
        phone: '0911111222',
        vehicle: 'Motorbike',
        active: false,
      })
      .expect(201);

    const inactive = await ctx.http
      .post('/admin/orders/dispatch')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({
        orderNumbers: [placed.orderNumber],
        courierId: created.body.courier.id,
      })
      .expect(409);
    expect(inactive.body.error.code).toBe('COURIER_INACTIVE');

    await ctx.http
      .patch(`/admin/couriers/${created.body.courier.id}`)
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ active: true })
      .expect(200);

    await ctx.http
      .post('/admin/orders/dispatch')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({
        orderNumbers: [placed.orderNumber],
        courierId: created.body.courier.id,
        expectedOn: '2026-12-25',
      })
      .expect(201);

    await ctx.http
      .post(`/admin/orders/${placed.orderNumber}/not-delivered`)
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ reason: 'Customer not available' })
      .expect(201);

    const history = await ctx.db.select().from(shipments);
    expect(history).toHaveLength(1);
    expect(history[0]?.status).toBe('failed');
    expect(history[0]?.isCurrent).toBe(false);

    await ctx.http
      .post('/admin/orders/dispatch')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({
        orderNumbers: [placed.orderNumber],
        courierId: created.body.courier.id,
      })
      .expect(201);
    expect(await ctx.db.select().from(shipments)).toHaveLength(2);
  });

  it('fails closed when dispatch or catalog staff confirm an order', async () => {
    const { product, zone } = await catalogFixture();
    const placed = await paidGuestOrder(product.id, zone.id);
    const dispatchCookie = await staffCookie('DISPATCH', 'dispatch@gibe.et');
    const catalogCookie = await staffCookie('CATALOG', 'catalog@gibe.et');

    await ctx.http
      .post(`/admin/orders/${placed.orderNumber}/confirm`)
      .set('Origin', ORIGIN)
      .set('Cookie', dispatchCookie)
      .expect(403);
    await ctx.http
      .post('/admin/orders/pack')
      .set('Origin', ORIGIN)
      .set('Cookie', catalogCookie)
      .send({ orderNumbers: [placed.orderNumber] })
      .expect(403);
  });

  it('hides private notes from guest tracking', async () => {
    const { cookie, product, zone } = await catalogFixture();
    const placed = await paidGuestOrder(product.id, zone.id);
    await ctx.http
      .post(`/admin/orders/${placed.orderNumber}/notes`)
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ text: 'Call before delivery' })
      .expect(201);

    const admin = await ctx.http
      .get(`/admin/orders/${placed.orderNumber}`)
      .set('Cookie', cookie)
      .expect(200);
    expect(
      admin.body.events.some(
        (event: { type: string; detail: string }) =>
          event.type === 'note' && event.detail === 'Call before delivery',
      ),
    ).toBe(true);

    const tracked = await ctx.http
      .get('/orders/lookup')
      .set('Cookie', placed.cookie)
      .query({ orderNumber: placed.orderNumber, phone: '+251911234567' })
      .expect(200);
    expect(
      tracked.body.events.some((event: { type: string }) => event.type === 'note'),
    ).toBe(false);
  });
});
