import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  discountCodes,
  orderItems,
  orders,
  products,
} from '../../src/database/schema/index.js';
import { createTestApp, type TestAppContext } from './create-test-app.js';
import { addPlace, extractCookies, seedAccessControl } from './factories.js';

const ORIGIN = 'http://localhost:3001';

type Line = {
  id: string;
  productId: string;
  variantId: string | null;
  quantity: number;
  selected: boolean;
  unitPriceEtb: string;
};
type Cart = {
  items: Line[];
  unavailable: Line[];
  subtotalEtb: string;
  paymentMinutes: number | null;
};

describe('Choosing what to check out (e2e)', () => {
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

  async function addProduct(over: Partial<typeof products.$inferInsert> = {}) {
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
        ...over,
      })
      .returning();
    return row!;
  }

  const addZone = () => addPlace(ctx.db);

  async function shopper() {
    const registered = await ctx.http
      .post('/auth/register')
      .set('Origin', ORIGIN)
      .send({
        fullName: 'Hana Tesfaye',
        email: `shopper.${randomUUID()}@gibe.et`,
        password: 'super-secure-password',
      })
      .expect(201);
    const cookie = Object.values(
      extractCookies(registered.headers['set-cookie']),
    )
      .map((item) => item.raw.split(';')[0])
      .join('; ');
    const send = (method: 'post' | 'put' | 'patch', path: string) =>
      ctx.http[method](path).set('Origin', ORIGIN).set('Cookie', cookie);
    const cart = async (): Promise<Cart> =>
      (await ctx.http.get('/cart').set('Cookie', cookie).expect(200)).body;
    return {
      cart,
      line: async (productId: string) => {
        const now = await cart();
        return [...now.items, ...now.unavailable].find(
          (item) => item.productId === productId,
        )!;
      },
      add: (productId: string, quantity = 1) =>
        send('post', '/cart/items').send({ productId, quantity }).expect(201),
      buyNow: (productId: string, quantity = 1) =>
        ctx.http
          .get(`/checkout/buy-now?productId=${productId}&quantity=${quantity}`)
          .set('Cookie', cookie),
      select: (selected: boolean, itemIds?: string[]) =>
        send('put', '/cart/selection').send({ selected, itemIds }),
      patch: (id: string, quantity: number) =>
        send('patch', `/cart/items/${id}`).send({ quantity }),
      hold: (buyNow?: object, acceptAvailable = false) =>
        send('post', '/checkout/hold').send({ buyNow, acceptAvailable }),
      held: async (): Promise<string[]> =>
        (
          await ctx.http.get('/checkout/hold').set('Cookie', cookie)
        ).body.hold?.items.map((item: Line) => item.productId) ?? [],
      preview: (code: string, buyNow?: object) =>
        send('post', '/discounts/preview').send({ code, buyNow }),
      place: (placeId: string, extras: object = {}) =>
        send('post', '/checkout')
          .set('Idempotency-Key', randomUUID())
          .send({
            name: 'Hana Tesfaye',
            phone: '0911234567',
            placeId,
            address: 'Bole Atlas',
            paymentTiming: 'pre',
            ...extras,
          }),
    };
  }

  const reserved = async (productId: string) => {
    const [row] = await ctx.db
      .select({ units: products.reservedQty })
      .from(products)
      .where(eq(products.id, productId));
    return row!.units;
  };
  const ordered = async () =>
    (await ctx.db.select().from(orderItems)).map((item) => item.productId);
  const expected = (cart: Cart) =>
    cart.items
      .filter((item) => item.selected)
      .map(({ productId, quantity, unitPriceEtb }) => ({
        productId,
        quantity,
        unitPriceEtb,
      }));

  it('ticks new items and counts only the ticked ones', async () => {
    const [laptop, mouse] = [
      await addProduct(),
      await addProduct({ priceEtb: '200.00' }),
    ];
    const buyer = await shopper();
    await buyer.add(laptop.id);
    await buyer.add(mouse.id, 2);
    expect((await buyer.cart()).subtotalEtb).toBe('1400.00');

    const mouseLine = await buyer.line(mouse.id);
    const one = await buyer.select(false, [mouseLine.id]).expect(200);
    expect(one.body.subtotalEtb).toBe('1000.00');
    expect(one.body.items).toHaveLength(2);

    // Survives a reload, and a new quantity does not tick it.
    await buyer.patch(mouseLine.id, 3).expect(200);
    expect(await buyer.line(mouse.id)).toMatchObject({
      quantity: 3,
      selected: false,
    });

    const none = await buyer.select(false).expect(200);
    expect(none.body).toMatchObject({
      subtotalEtb: '0.00',
      paymentMinutes: null,
    });
    const all = await buyer.select(true).expect(200);
    expect(all.body.subtotalEtb).toBe('1600.00');

    // Adding it again means the shopper wants it.
    await buyer.select(false, [mouseLine.id]).expect(200);
    await buyer.add(mouse.id);
    expect(await buyer.line(mouse.id)).toMatchObject({
      quantity: 4,
      selected: true,
    });
  });

  it("cannot tick another customer's items", async () => {
    const laptop = await addProduct();
    const [owner, other] = [await shopper(), await shopper()];
    await owner.add(laptop.id);
    await other.add(laptop.id);
    await other.select(false, [(await owner.line(laptop.id)).id]).expect(200);
    expect((await owner.line(laptop.id)).selected).toBe(true);
    expect((await other.line(laptop.id)).selected).toBe(true);
  });

  it('holds and orders only the ticked items, and keeps the rest', async () => {
    const [laptop, mouse] = [await addProduct(), await addProduct()];
    const zone = await addZone();
    const buyer = await shopper();
    await buyer.add(laptop.id);
    await buyer.add(mouse.id, 2);
    await buyer.select(false, [(await buyer.line(mouse.id)).id]).expect(200);

    await buyer.hold().expect(200);
    expect(await buyer.held()).toEqual([laptop.id]);
    expect(await reserved(mouse.id)).toBe(0);

    const placed = await buyer
      .place(zone, { expectedItems: expected(await buyer.cart()) })
      .expect(201);
    expect(placed.body.totalEtb).toBe('1250.00');
    expect(await ordered()).toEqual([laptop.id]);
    expect(await reserved(laptop.id)).toBe(1);
    expect(await reserved(mouse.id)).toBe(0);

    // What is left waits in the cart, ticked again for next time.
    const left = await buyer.cart();
    expect(left.items).toMatchObject([
      { productId: mouse.id, quantity: 2, selected: true },
    ]);
    expect(await buyer.held()).toEqual([]);
  });

  it('refuses an order with nothing ticked', async () => {
    const laptop = await addProduct();
    const zone = await addZone();
    const buyer = await shopper();
    await buyer.add(laptop.id);
    await buyer.select(false).expect(200);
    await buyer.hold().expect(200);
    expect(await buyer.held()).toEqual([]);
    const refused = await buyer.place(zone).expect(400);
    expect(refused.body.error.message).toBe(
      'Select at least one item to check out.',
    );
    expect(await ctx.db.select().from(orders)).toHaveLength(0);
  });

  it('puts an item back on sale the moment it is unticked in checkout', async () => {
    const [laptop, mouse] = [await addProduct(), await addProduct()];
    const buyer = await shopper();
    await buyer.add(laptop.id);
    await buyer.add(mouse.id);
    await buyer.hold().expect(200);
    expect(await reserved(mouse.id)).toBe(1);
    await buyer.select(false, [(await buyer.line(mouse.id)).id]).expect(200);
    expect(await reserved(mouse.id)).toBe(0);
    expect(await reserved(laptop.id)).toBe(1);
  });

  it('buys one product now without touching the cart', async () => {
    const [laptop, mouse] = [await addProduct(), await addProduct()];
    const zone = await addZone();
    const buyer = await shopper();
    await buyer.add(laptop.id, 3);
    await buyer.add(mouse.id, 2);
    await buyer.select(false, [(await buyer.line(laptop.id)).id]).expect(200);
    const before = await buyer.cart();

    // The mouse is in the cart too, with another quantity.
    const now = { productId: mouse.id, quantity: 1 };
    const priced = await buyer.buyNow(mouse.id).expect(200);
    expect(priced.body).toMatchObject({
      subtotalEtb: '1000.00',
      items: [{ productId: mouse.id, quantity: 1, selected: true }],
    });
    const held = await buyer.hold(now).expect(200);
    expect(held.body.hold.buyNow).toEqual({ ...now, variantId: null });
    expect(await buyer.held()).toEqual([mouse.id]);

    // Working in the cart does not free what is being bought.
    await buyer.select(true).expect(200);
    await buyer.select(false, [(await buyer.line(laptop.id)).id]).expect(200);
    expect(await reserved(mouse.id)).toBe(1);

    // Another "Buy now" replaces the first one and frees its units.
    const screen = await addProduct();
    const other = { productId: screen.id, quantity: 2 };
    await buyer.hold(other).expect(200);
    expect(await reserved(mouse.id)).toBe(0);
    const placed = await buyer
      .place(zone, {
        buyNow: other,
        expectedItems: [{ ...other, unitPriceEtb: '1000.00' }],
      })
      .expect(201);
    expect(placed.body.totalEtb).toBe('2250.00');
    expect(await ordered()).toEqual([screen.id]);
    expect(await reserved(screen.id)).toBe(2);
    expect(await buyer.cart()).toEqual(before);
  });

  it('goes back to the cart after "Buy now" was left', async () => {
    const [laptop, mouse] = [await addProduct(), await addProduct()];
    const buyer = await shopper();
    await buyer.add(laptop.id);
    await buyer.hold({ productId: mouse.id, quantity: 1 }).expect(200);
    const held = await buyer.hold().expect(200);
    expect(held.body.hold.buyNow).toBeNull();
    expect(await buyer.held()).toEqual([laptop.id]);
    expect(await reserved(mouse.id)).toBe(0);
  });

  it('refuses to buy what is not there, and can lower the quantity', async () => {
    const laptop = await addProduct({ stockQty: 2 });
    const buyer = await shopper();
    await buyer.hold({ productId: randomUUID(), quantity: 1 }).expect(404);
    const item = { productId: laptop.id, quantity: 3 };
    const refused = await buyer.hold(item).expect(409);
    expect(refused.body.error.details.items).toMatchObject([
      { productId: laptop.id, requestedQty: 3, availableQty: 2 },
    ]);
    const less = await buyer.hold(item, true).expect(200);
    expect(less.body.hold.buyNow.quantity).toBe(2);
  });

  it('is not blocked by a sold-out item that is unticked', async () => {
    const [laptop, router] = [await addProduct(), await addProduct()];
    const zone = await addZone();
    const buyer = await shopper();
    await buyer.add(laptop.id);
    await buyer.add(router.id);
    await ctx.db
      .update(products)
      .set({ stockQty: 0 })
      .where(eq(products.id, router.id));

    await buyer.hold().expect(409);
    const line = (await buyer.cart()).unavailable[0]!;
    expect(line).toMatchObject({ productId: router.id, selected: true });
    await buyer.select(false, [line.id]).expect(200);
    await buyer.hold().expect(200);
    await buyer.place(zone).expect(201);
    expect(await ordered()).toEqual([laptop.id]);
    expect((await buyer.cart()).unavailable).toHaveLength(1);
  });

  it('checks a discount code against the ticked items only', async () => {
    const [laptop, mouse] = [
      await addProduct({ priceEtb: '9000.00' }),
      await addProduct({ priceEtb: '1000.00' }),
    ];
    const zone = await addZone();
    await ctx.db.insert(discountCodes).values({
      code: 'TEN',
      kind: 'percent',
      value: '10.00',
      minOrderEtb: '5000.00',
      active: true,
    });
    const buyer = await shopper();
    await buyer.add(laptop.id);
    await buyer.add(mouse.id);
    expect((await buyer.preview('TEN')).body.amountEtb).toBe('1000.00');

    await buyer.select(false, [(await buyer.line(mouse.id)).id]).expect(200);
    expect((await buyer.preview('TEN')).body.amountEtb).toBe('900.00');

    await buyer.select(true).expect(200);
    await buyer.select(false, [(await buyer.line(laptop.id)).id]).expect(200);
    expect((await buyer.preview('TEN')).status).toBe(400);
    expect((await buyer.place(zone, { discountCode: 'TEN' })).status).toBe(400);

    // "Buy now" counts only itself, whatever is ticked in the cart.
    const buyNow = { productId: laptop.id, quantity: 1 };
    expect((await buyer.preview('TEN', buyNow)).body.amountEtb).toBe('900.00');
    const placed = await buyer
      .place(zone, { discountCode: 'TEN', buyNow })
      .expect(201);
    expect(placed.body.totalEtb).toBe('8350.00');
  });

  it('stops an order when another tab changed the ticks', async () => {
    const [laptop, mouse] = [await addProduct(), await addProduct()];
    const zone = await addZone();
    const buyer = await shopper();
    await buyer.add(laptop.id);
    await buyer.add(mouse.id);
    const seen = expected(await buyer.cart());
    await buyer.select(false, [(await buyer.line(mouse.id)).id]).expect(200);
    const refused = await buyer.place(zone, { expectedItems: seen });
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('PRICE_CHANGED');
    expect(await ctx.db.select().from(orders)).toHaveLength(0);
  });

  it('places one order when two tabs confirm the same cart together', async () => {
    const [laptop, mouse] = [await addProduct(), await addProduct()];
    const zone = await addZone();
    const buyer = await shopper();
    await buyer.add(laptop.id);
    await buyer.add(mouse.id);
    await buyer.select(false, [(await buyer.line(mouse.id)).id]).expect(200);
    const seen = expected(await buyer.cart());
    const answers = await Promise.all(
      [1, 2, 3].map(() => buyer.place(zone, { expectedItems: seen })),
    );
    const statuses = answers.map((answer) => answer.status);
    expect(statuses.filter((status) => status === 201)).toHaveLength(1);
    expect(statuses.filter((status) => status === 409)).toHaveLength(2);
    expect(await ordered()).toEqual([laptop.id]);
    expect(await reserved(laptop.id)).toBe(1);
    expect((await buyer.cart()).items).toHaveLength(1);
  });
});
