import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  customers,
  orderItems,
  orders,
  products,
  reviewPrompts,
} from '../../src/database/schema/index.js';
import { ReviewPromptsService } from '../../src/modules/reviews/review-prompts.service.js';
import { createTestApp, type TestAppContext } from './create-test-app.js';
import { firstCookiePair } from './factories.js';

const ORIGIN = 'http://localhost:3001';
const DAY = 24 * 60 * 60_000;
const PHONE = '+251911234567';

describe('Reviews by buyers (e2e)', () => {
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

  const send = (path: string, cookie: string, body: object = {}) =>
    ctx.http.post(path).set('Origin', ORIGIN).set('Cookie', cookie).send(body);
  const read = (path: string, cookie: string) =>
    ctx.http.get(path).set('Cookie', cookie).expect(200);

  async function shopper() {
    const email = `buyer.${randomUUID()}@gibe.et`;
    const res = await send('/auth/register', '', {
      fullName: 'Hana Tesfaye',
      email,
      password: 'super-secure-password',
    }).expect(201);
    const [row] = await ctx.db
      .select()
      .from(customers)
      .where(eq(customers.email, email));
    return { id: row!.id, cookie: firstCookiePair(res.headers['set-cookie']) };
  }

  async function addProduct() {
    const sku = `SKU-${randomUUID().slice(0, 8)}`;
    const [row] = await ctx.db
      .insert(products)
      .values({
        name: 'Latitude 5440',
        slug: sku.toLowerCase(),
        sku,
        status: 'active',
        priceEtb: '1000.00',
        stockQty: 5,
      })
      .returning();
    return row!;
  }

  async function addOrder(
    customerId: string,
    productIds: string[],
    over: Partial<typeof orders.$inferInsert> = {},
  ) {
    const total = `${productIds.length * 1000}.00`;
    const [order] = await ctx.db
      .insert(orders)
      .values({
        orderNumber: `GIBE-2026-${Math.floor(Math.random() * 1e8)}`,
        customerId,
        customerName: 'Hana Tesfaye',
        phone: PHONE,
        deliveryZoneName: 'Bole',
        deliveryAddress: 'Bole Atlas',
        fulfillmentType: 'Delivery',
        placeName: 'Bole Atlas',
        placeLat: 9.0,
        placeLng: 38.78,
        deliveryKm: 3,
        pricePerKmEtb: '20.00',
        subtotalEtb: total,
        deliveryFeeEtb: '0.00',
        totalEtb: total,
        paymentMethod: 'CHAPA',
        paymentStatus: 'success',
        stage: 'delivered',
        deliveredAt: new Date(),
        ...over,
      })
      .returning();
    await ctx.db.insert(orderItems).values(
      productIds.map((productId) => ({
        orderId: order!.id,
        productId,
        productName: 'Latitude 5440',
        sku: 'SKU',
        quantity: 1,
        unitPriceEtb: '1000.00',
        lineTotalEtb: '1000.00',
      })),
    );
    return order!;
  }

  it('takes a review only from the account that got the product', async () => {
    const [buyer, stranger] = [await shopper(), await shopper()];
    const product = await addProduct();
    const path = `/products/${product.id}/reviews`;
    const order = await addOrder(buyer.id, [product.id], {
      stage: 'dispatched',
      deliveredAt: null,
    });
    expect((await send(path, buyer.cookie, { rating: 5 })).status).toBe(403);
    expect(
      (await read(`/me/products/${product.id}/review`, buyer.cookie)).body,
    ).toEqual({ canReview: false, review: null });

    await ctx.db
      .update(orders)
      .set({ stage: 'delivered', deliveredAt: new Date() })
      .where(eq(orders.id, order.id));
    // Knowing the buyer's phone number does not help.
    await ctx.db
      .update(customers)
      .set({ phone: PHONE })
      .where(eq(customers.id, stranger.id));
    const tried = await send(path, stranger.cookie, {
      rating: 1,
      phone: PHONE,
    });
    expect(tried.status).toBe(403);
    expect((await send(path, '', { rating: 1, phone: PHONE })).status).toBe(
      401,
    );

    expect(
      (await read(`/me/orders/${order.orderNumber}`, buyer.cookie)).body
        .items[0].canReview,
    ).toBe(true);
    const saved = await send(path, buyer.cookie, { rating: 4 }).expect(201);
    expect(saved.body.review).toMatchObject({ rating: 4, comment: null });
    expect((await send(path, buyer.cookie, { rating: 5 })).status).toBe(409);
    const mine = await read(`/me/products/${product.id}/review`, buyer.cookie);
    expect(mine.body).toMatchObject({
      canReview: false,
      review: { rating: 4 },
    });
    const shown = await ctx.http.get(`/products/${product.slug}/reviews`);
    expect(shown.body.items).toHaveLength(1);
    expect(
      (await read(`/me/orders/${order.orderNumber}`, buyer.cookie)).body
        .items[0].canReview,
    ).toBe(false);
  });

  it('asks again after 1, 3 and 7 days, then stops', async () => {
    const buyer = await shopper();
    const order = await addOrder(buyer.id, [(await addProduct()).id]);
    const prompts = ctx.app.get(ReviewPromptsService);
    let now = Date.now();
    const asked = async () =>
      (await prompts.next(buyer.id, new Date(now))).order?.orderNumber ?? null;

    for (const days of [1, 3, 7]) {
      expect(await asked()).toBe(order.orderNumber);
      await prompts.close(buyer.id, order.orderNumber, new Date(now));
      // A second tab.
      await prompts.close(buyer.id, order.orderNumber, new Date(now));
      expect(await asked()).toBeNull();
      now += days * DAY - 1000;
      expect(await asked()).toBeNull();
      now += 2000;
    }
    expect(await asked()).toBe(order.orderNumber);
    await prompts.close(buyer.id, order.orderNumber, new Date(now));
    now += 10 * DAY;
    expect(await asked()).toBeNull();
  });

  it('asks only about new, paid deliveries that are not rated yet', async () => {
    const buyer = await shopper();
    const [first, second] = [await addProduct(), await addProduct()];
    const prompt = async () =>
      (await read('/me/review-prompt', buyer.cookie)).body.order;
    await addOrder(buyer.id, [first.id], {
      deliveredAt: new Date(Date.now() - 31 * DAY),
    });
    await addOrder(buyer.id, [first.id], { paymentStatus: 'pending' });
    expect(await prompt()).toBeNull();

    const order = await addOrder(buyer.id, [first.id, second.id]);
    expect((await prompt()).items).toHaveLength(2);
    await send(`/products/${first.id}/reviews`, buyer.cookie, {
      rating: 5,
      comment: 'Fast laptop',
    }).expect(201);
    expect(
      (await prompt()).items.map(
        (item: { productId: string }) => item.productId,
      ),
    ).toEqual([second.id]);

    // Someone else's order cannot be closed.
    const other = await shopper();
    await send(
      `/me/review-prompt/${order.orderNumber}/close`,
      other.cookie,
    ).expect(204);
    expect(await ctx.db.select().from(reviewPrompts)).toHaveLength(0);
    await send(
      `/me/review-prompt/${order.orderNumber}/close`,
      buyer.cookie,
    ).expect(204);
    expect(await prompt()).toBeNull();
  });
});
