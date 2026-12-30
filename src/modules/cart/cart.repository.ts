import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, ne } from 'drizzle-orm';
import { addMoney, toMoney } from '../../common/money/etb.js';
import type { Database } from '../../database/database.client.js';
import { DB } from '../../database/database.tokens.js';
import {
  brands,
  cartItems,
  carts,
  categories,
  guestIdentities,
  productImages,
  productVariants,
  products,
} from '../../database/schema/index.js';
import type { SellableOffer, StoredCartLine } from './cart.types.js';

@Injectable()
export class CartRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async findGuestByHash(tokenHash: string) {
    const [row] = await this.db
      .select()
      .from(guestIdentities)
      .where(eq(guestIdentities.guestTokenHash, tokenHash))
      .limit(1);
    return row ?? null;
  }

  async createGuest(tokenHash: string) {
    const [row] = await this.db
      .insert(guestIdentities)
      .values({ guestTokenHash: tokenHash })
      .returning();
    return row!;
  }

  async touchGuest(guestId: string) {
    await this.db
      .update(guestIdentities)
      .set({ lastSeenAt: new Date() })
      .where(eq(guestIdentities.id, guestId));
  }

  async linkGuestToCustomer(guestId: string, customerId: string) {
    await this.db
      .update(guestIdentities)
      .set({ customerId, lastSeenAt: new Date() })
      .where(eq(guestIdentities.id, guestId));
  }

  async findCustomerCart(customerId: string) {
    const [row] = await this.db
      .select()
      .from(carts)
      .where(eq(carts.customerId, customerId))
      .limit(1);
    return row ?? null;
  }

  async getOrCreateCustomerCart(customerId: string) {
    const existing = await this.findCustomerCart(customerId);
    if (existing) return existing;
    const [created] = await this.db
      .insert(carts)
      .values({ customerId })
      .returning();
    return created!;
  }

  async listCustomerLines(cartId: string): Promise<StoredCartLine[]> {
    const rows = await this.db
      .select({
        id: cartItems.id,
        productId: cartItems.productId,
        variantId: cartItems.variantId,
        quantity: cartItems.quantity,
        selected: cartItems.selected,
      })
      .from(cartItems)
      .where(eq(cartItems.cartId, cartId))
      .orderBy(asc(cartItems.createdAt));
    return rows;
  }

  async findCustomerLine(cartId: string, lineId: string) {
    const [row] = await this.db
      .select()
      .from(cartItems)
      .where(and(eq(cartItems.cartId, cartId), eq(cartItems.id, lineId)))
      .limit(1);
    return row ?? null;
  }

  async findCustomerLineByProduct(
    cartId: string,
    productId: string,
    variantId: string | null,
  ) {
    const [row] = await this.db
      .select()
      .from(cartItems)
      .where(
        and(
          eq(cartItems.cartId, cartId),
          eq(cartItems.productId, productId),
          variantId
            ? eq(cartItems.variantId, variantId)
            : isNull(cartItems.variantId),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async insertCustomerLine(
    cartId: string,
    line: { productId: string; variantId: string | null; quantity: number },
  ) {
    const [row] = await this.db
      .insert(cartItems)
      .values({ cartId, ...line })
      .returning();
    await this.touchCart(cartId);
    return row!;
  }

  async updateCustomerLine(
    lineId: string,
    values: { quantity: number; selected?: boolean },
  ) {
    const [row] = await this.db
      .update(cartItems)
      .set(values)
      .where(eq(cartItems.id, lineId))
      .returning();
    if (row) await this.touchCart(row.cartId);
    return row ?? null;
  }

  /** Without `lineIds`: every line of the cart. */
  async selectCustomerLines(
    cartId: string,
    selected: boolean,
    lineIds?: string[],
  ) {
    await this.db
      .update(cartItems)
      .set({ selected })
      .where(
        and(
          eq(cartItems.cartId, cartId),
          lineIds ? inArray(cartItems.id, lineIds) : undefined,
        ),
      );
    await this.touchCart(cartId);
  }

  /** Exactly this many of one product, and it is the only selected line. */
  async selectOnlyCustomerLine(
    cartId: string,
    line: { productId: string; variantId: string | null; quantity: number },
  ) {
    await this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(cartItems)
        .values({ cartId, ...line, selected: true })
        .onConflictDoUpdate({
          target: [cartItems.cartId, cartItems.productId, cartItems.variantId],
          set: { quantity: line.quantity, selected: true },
        })
        .returning({ id: cartItems.id });
      await tx
        .update(cartItems)
        .set({ selected: false })
        .where(and(eq(cartItems.cartId, cartId), ne(cartItems.id, row!.id)));
    });
    await this.touchCart(cartId);
  }

  async deleteCustomerLine(cartId: string, lineId: string) {
    await this.db
      .delete(cartItems)
      .where(and(eq(cartItems.cartId, cartId), eq(cartItems.id, lineId)));
    await this.touchCart(cartId);
  }

  async clearCustomerCart(cartId: string) {
    await this.db.delete(cartItems).where(eq(cartItems.cartId, cartId));
    await this.touchCart(cartId);
  }

  async findOffer(
    productId: string,
    variantId: string | null,
  ): Promise<
    | { kind: 'missing' }
    | { kind: 'needs_variant' }
    | { kind: 'ok'; offer: SellableOffer }
  > {
    const [row] = await this.db
      .select({
        id: products.id,
        name: products.name,
        slug: products.slug,
        sku: products.sku,
        priceEtb: products.priceEtb,
        stockQty: products.stockQty,
        reservedQty: products.reservedQty,
        allowBackorder: products.allowBackorder,
        prepayOnly: products.prepayOnly,
        brandName: brands.name,
        brandStatus: brands.status,
        categoryStatus: categories.status,
        status: products.status,
        brandId: products.brandId,
        categoryId: products.categoryId,
      })
      .from(products)
      .leftJoin(brands, eq(products.brandId, brands.id))
      .leftJoin(categories, eq(products.categoryId, categories.id))
      .where(eq(products.id, productId))
      .limit(1);

    if (!row || row.status !== 'active') return { kind: 'missing' };
    if (row.brandId && row.brandStatus !== 'active') return { kind: 'missing' };
    if (row.categoryId && row.categoryStatus !== 'active') {
      return { kind: 'missing' };
    }

    const variants = await this.db
      .select()
      .from(productVariants)
      .where(
        and(
          eq(productVariants.productId, productId),
          eq(productVariants.isActive, true),
        ),
      );
    const image = await this.firstImage(productId);

    if (variants.length > 0 && !variantId) return { kind: 'needs_variant' };

    if (variantId) {
      const variant = variants.find((item) => item.id === variantId);
      if (!variant) return { kind: 'missing' };
      return {
        kind: 'ok',
        offer: {
          productId,
          variantId,
          name: row.name,
          slug: row.slug,
          brand: row.brandName ?? '',
          sku: variant.sku,
          image,
          unitPriceEtb: addMoney(row.priceEtb, variant.extraEtb),
          availableQty: Math.max(0, variant.stockQty - variant.reservedQty),
          allowBackorder: row.allowBackorder,
          prepayOnly: row.prepayOnly,
        },
      };
    }

    return {
      kind: 'ok',
      offer: {
        productId,
        variantId: null,
        name: row.name,
        slug: row.slug,
        brand: row.brandName ?? '',
        sku: row.sku,
        image,
        unitPriceEtb: toMoney(row.priceEtb),
        availableQty: Math.max(0, row.stockQty - row.reservedQty),
        allowBackorder: row.allowBackorder,
        prepayOnly: row.prepayOnly,
      },
    };
  }

  async findOffers(
    lines: StoredCartLine[],
  ): Promise<Map<string, SellableOffer>> {
    const offers = new Map<string, SellableOffer>();
    for (const line of lines) {
      const found = await this.findOffer(line.productId, line.variantId);
      if (found.kind === 'ok') offers.set(line.id, found.offer);
    }
    return offers;
  }

  /** Name and picture of products a cart still lists but the shop cannot sell now. */
  async describeProducts(productIds: string[]) {
    if (productIds.length === 0) return [];
    const rows = await this.db
      .select({
        id: products.id,
        name: products.name,
        slug: products.slug,
      })
      .from(products)
      .where(inArray(products.id, productIds));
    return Promise.all(
      rows.map(async (row) => ({
        ...row,
        image: await this.firstImage(row.id),
      })),
    );
  }

  private async firstImage(productId: string): Promise<string> {
    const [image] = await this.db
      .select({ url: productImages.url })
      .from(productImages)
      .where(eq(productImages.productId, productId))
      .orderBy(asc(productImages.sortOrder))
      .limit(1);
    return image?.url ?? '';
  }

  private async touchCart(cartId: string) {
    await this.db
      .update(carts)
      .set({ updatedAt: new Date() })
      .where(eq(carts.id, cartId));
  }
}
