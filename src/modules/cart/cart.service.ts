import { HttpStatus, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { NodeRequest, NodeResponse } from '@nestjs/platform-node';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import { addMoney, toMoney } from '../../common/money/etb.js';
import { stockKey } from '../stock-holds/stock-hold.rules.js';
import { StockHoldService } from '../stock-holds/stock-hold.service.js';
import { CartCache } from './cart.cache.js';
import { CartOwnerService } from './cart-owner.service.js';
import { CartRepository } from './cart.repository.js';
import type {
  CartOwner,
  GuestCartRecord,
  PricedCart,
  PricedCartLine,
  SellableOffer,
  StoredCartLine,
  UnavailableCartLine,
} from './cart.types.js';
import type { AddCartItemBody } from './dto/add-cart-item.body.js';
import type { PatchCartItemBody } from './dto/patch-cart-item.body.js';
import type { SelectCartItemsBody } from './dto/select-cart-items.body.js';
import { GuestCartCookie } from './guest-cart.cookie.js';

const EMPTY_CART: PricedCart = {
  items: [],
  unavailable: [],
  subtotalEtb: '0.00',
  paymentMinutes: null,
};

@Injectable()
export class CartService {
  constructor(
    private readonly owners: CartOwnerService,
    private readonly carts: CartRepository,
    private readonly cache: CartCache,
    private readonly guestCookies: GuestCartCookie,
    private readonly holds: StockHoldService,
  ) {}

  async get(request: NodeRequest, response: NodeResponse): Promise<PricedCart> {
    const owner = await this.owners.resolve(request, response, {
      createGuest: false,
    });
    if (!owner) return EMPTY_CART;
    return this.priceOwner(owner);
  }

  async add(
    request: NodeRequest,
    response: NodeResponse,
    body: AddCartItemBody,
  ): Promise<PricedCart> {
    const owner = await this.requireOwner(request, response);
    const offer = await this.requireOffer(
      owner,
      body.productId,
      body.variantId ?? null,
    );
    const lines = await this.loadLines(owner);
    const existing = lines.find(
      (line) =>
        line.productId === body.productId &&
        line.variantId === (body.variantId ?? null),
    );
    const nextQty = (existing?.quantity ?? 0) + body.quantity;
    this.assertStock(offer, nextQty);
    if (existing) {
      // Adding it again means the shopper wants it now.
      await this.writeLine(owner, existing.id, {
        quantity: nextQty,
        selected: true,
      });
    } else {
      await this.insertLine(owner, {
        id: randomUUID(),
        productId: body.productId,
        variantId: body.variantId ?? null,
        quantity: nextQty,
        selected: true,
      });
    }
    return this.priceOwner(owner);
  }

  /** Sets the exact quantity, however many the cart had, and selects only it. */
  async buyNow(
    request: NodeRequest,
    response: NodeResponse,
    body: AddCartItemBody,
  ): Promise<PricedCart> {
    const owner = await this.requireOwner(request, response);
    const line = {
      productId: body.productId,
      variantId: body.variantId ?? null,
      quantity: body.quantity,
    };
    const offer = await this.requireOffer(
      owner,
      line.productId,
      line.variantId,
    );
    this.assertStock(offer, line.quantity);
    if (owner.kind === 'customer') {
      const cart = await this.carts.getOrCreateCustomerCart(owner.customerId);
      await this.carts.selectOnlyCustomerLine(cart.id, line);
      await this.holds.trimToCart(owner.customerId);
    } else {
      await this.changeGuestLines(owner, (items) => {
        const same = items.find((item) => stockKey(item) === stockKey(line));
        return [
          ...items
            .filter((item) => item !== same)
            .map((item) => ({ ...item, selected: false })),
          { id: same?.id ?? randomUUID(), ...line, selected: true },
        ];
      });
    }
    return this.priceOwner(owner);
  }

  /** Never checks stock, so a sold-out line can always be unselected. */
  async select(
    request: NodeRequest,
    response: NodeResponse,
    body: SelectCartItemsBody,
  ): Promise<PricedCart> {
    const owner = await this.requireOwner(request, response);
    const { selected, itemIds } = body;
    if (owner.kind === 'customer') {
      const cart = await this.carts.findCustomerCart(owner.customerId);
      if (cart) {
        await this.carts.selectCustomerLines(cart.id, selected, itemIds);
        await this.holds.trimToCart(owner.customerId);
      }
    } else {
      await this.changeGuestLines(owner, (items) =>
        items.map((item) =>
          !itemIds || itemIds.includes(item.id) ? { ...item, selected } : item,
        ),
      );
    }
    return this.priceOwner(owner);
  }

  async patch(
    request: NodeRequest,
    response: NodeResponse,
    lineId: string,
    body: PatchCartItemBody,
  ): Promise<PricedCart> {
    const owner = await this.requireOwner(request, response);
    const line = (await this.loadLines(owner)).find(
      (item) => item.id === lineId,
    );
    if (!line) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'That cart line was not found.',
      );
    }
    if (body.quantity === 0) {
      await this.deleteLine(owner, lineId);
      return this.priceOwner(owner);
    }
    const offer = await this.requireOffer(
      owner,
      line.productId,
      line.variantId,
    );
    this.assertStock(offer, body.quantity);
    await this.writeLine(owner, lineId, { quantity: body.quantity });
    return this.priceOwner(owner);
  }

  async remove(
    request: NodeRequest,
    response: NodeResponse,
    lineId: string,
  ): Promise<PricedCart> {
    const owner = await this.requireOwner(request, response);
    await this.deleteLine(owner, lineId);
    return this.priceOwner(owner);
  }

  async clear(
    request: NodeRequest,
    response: NodeResponse,
  ): Promise<PricedCart> {
    const owner = await this.owners.resolve(request, response, {
      createGuest: false,
    });
    if (!owner) return EMPTY_CART;
    if (owner.kind === 'customer') {
      const cart = await this.carts.findCustomerCart(owner.customerId);
      if (cart) await this.carts.clearCustomerCart(cart.id);
      await this.holds.trimToCart(owner.customerId);
    } else {
      await this.cache.setGuest(owner.tokenHash, {
        guestId: owner.guestId,
        items: [],
      });
    }
    return EMPTY_CART;
  }

  async resolveOwner(
    request: NodeRequest,
    response: NodeResponse,
  ): Promise<CartOwner | null> {
    return this.owners.resolve(request, response, { createGuest: false });
  }

  /** What an order takes from this cart. */
  async selectedLines(owner: CartOwner): Promise<StoredCartLine[]> {
    return (await this.loadLines(owner)).filter((line) => line.selected);
  }

  /**
   * After an order: its lines leave the cart, the others are selected again. A
   * signed-in cart is handled inside the order's own transaction.
   */
  async removeOrderedFromGuest(
    owner: CartOwner,
    lineIds: string[],
  ): Promise<void> {
    if (owner.kind === 'customer') return;
    await this.changeGuestLines(owner, (items) =>
      items
        .filter((item) => !lineIds.includes(item.id))
        .map((item) => ({ ...item, selected: true })),
    );
  }

  paymentMinutes(productIds: string[]): Promise<number> {
    return this.holds.paymentMinutes(productIds);
  }

  findOffer(productId: string, variantId: string | null) {
    return this.carts.findOffer(productId, variantId);
  }

  /** Live subtotal for discount preview. */
  async currentSubtotal(
    request: NodeRequest,
    response: NodeResponse,
  ): Promise<string> {
    const cart = await this.get(request, response);
    return cart.subtotalEtb;
  }

  async mergeOnLogin(
    customerId: string,
    request: NodeRequest,
    response: NodeResponse,
  ): Promise<void> {
    const tokenHash = this.guestCookies.readHash(request);
    if (!tokenHash) return;
    const guest = await this.carts.findGuestByHash(tokenHash);
    const record = await this.cache.getGuest(tokenHash);
    this.guestCookies.clear(response);
    await this.cache.deleteGuest(tokenHash);
    if (!guest) return;
    await this.carts.linkGuestToCustomer(guest.id, customerId);
    if (!record?.items.length) return;

    const cart = await this.carts.getOrCreateCustomerCart(customerId);
    const existing = await this.carts.listCustomerLines(cart.id);
    for (const guestLine of record.items) {
      const offerResult = await this.carts.findOffer(
        guestLine.productId,
        guestLine.variantId,
      );
      if (offerResult.kind !== 'ok') continue;
      const match = existing.find(
        (line) =>
          line.productId === guestLine.productId &&
          line.variantId === guestLine.variantId,
      );
      const merged = this.cappedQuantity(
        offerResult.offer,
        (match?.quantity ?? 0) + guestLine.quantity,
      );
      if (match) {
        await this.carts.updateCustomerLine(match.id, { quantity: merged });
        match.quantity = merged;
      } else {
        const created = await this.carts.insertCustomerLine(cart.id, {
          productId: guestLine.productId,
          variantId: guestLine.variantId,
          quantity: merged,
        });
        existing.push({
          id: created.id,
          productId: created.productId,
          variantId: created.variantId,
          quantity: created.quantity,
          selected: created.selected,
        });
      }
    }
  }

  private async requireOwner(
    request: NodeRequest,
    response: NodeResponse,
  ): Promise<CartOwner> {
    const owner = await this.owners.resolve(request, response, {
      createGuest: true,
    });
    if (!owner) {
      throw new AppError(
        ErrorCode.INTERNAL,
        HttpStatus.INTERNAL_SERVER_ERROR,
        'Could not open a cart.',
      );
    }
    return owner;
  }

  private async requireOffer(
    owner: CartOwner,
    productId: string,
    variantId: string | null,
  ): Promise<SellableOffer> {
    const found = await this.carts.findOffer(productId, variantId);
    if (found.kind === 'needs_variant') {
      throw new AppError(
        ErrorCode.CONFLICT,
        HttpStatus.CONFLICT,
        'Choose a variant to add this product.',
      );
    }
    if (found.kind !== 'ok') {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'That product is not available.',
      );
    }
    const own = await this.ownUnits(owner);
    const offer = withOwnUnits(found.offer, own);
    if (!offer.allowBackorder && offer.availableQty < 1) {
      throw stockUnavailable(offer.availableQty);
    }
    return offer;
  }

  /** Units this buyer already holds at checkout are not taken from them. */
  private async ownUnits(owner: CartOwner): Promise<Map<string, number>> {
    return owner.kind === 'customer'
      ? this.holds.heldByCustomer(owner.customerId)
      : new Map();
  }

  private cappedQuantity(offer: SellableOffer, quantity: number): number {
    if (offer.allowBackorder) return Math.max(1, quantity);
    if (offer.availableQty < 1) throw stockUnavailable(0);
    return Math.min(quantity, offer.availableQty);
  }

  private assertStock(offer: SellableOffer, quantity: number): void {
    if (!offer.allowBackorder && quantity > offer.availableQty) {
      throw stockUnavailable(offer.availableQty);
    }
  }

  private async loadLines(owner: CartOwner): Promise<StoredCartLine[]> {
    if (owner.kind === 'customer') {
      const cart = await this.carts.findCustomerCart(owner.customerId);
      return cart ? this.carts.listCustomerLines(cart.id) : [];
    }
    return this.guestLines(await this.cache.getGuest(owner.tokenHash));
  }

  /** Carts saved before lines could be unselected have no `selected`. */
  private guestLines(record: GuestCartRecord | null): StoredCartLine[] {
    return (record?.items ?? []).map((line) => ({
      ...line,
      selected: line.selected ?? true,
    }));
  }

  private async changeGuestLines(
    owner: Extract<CartOwner, { kind: 'guest' }>,
    change: (items: StoredCartLine[]) => StoredCartLine[],
  ) {
    const record = await this.cache.getGuest(owner.tokenHash);
    await this.cache.setGuest(owner.tokenHash, {
      guestId: owner.guestId,
      items: change(this.guestLines(record)),
    });
  }

  private async insertLine(owner: CartOwner, line: StoredCartLine) {
    if (owner.kind === 'customer') {
      const cart = await this.carts.getOrCreateCustomerCart(owner.customerId);
      await this.carts.insertCustomerLine(cart.id, {
        productId: line.productId,
        variantId: line.variantId,
        quantity: line.quantity,
      });
      return;
    }
    await this.changeGuestLines(owner, (items) => [...items, line]);
  }

  private async writeLine(
    owner: CartOwner,
    lineId: string,
    values: { quantity: number; selected?: boolean },
  ) {
    if (owner.kind === 'customer') {
      await this.carts.updateCustomerLine(lineId, values);
      await this.holds.trimToCart(owner.customerId);
      return;
    }
    await this.changeGuestLines(owner, (items) =>
      items.map((line) => (line.id === lineId ? { ...line, ...values } : line)),
    );
  }

  private async deleteLine(owner: CartOwner, lineId: string) {
    if (owner.kind === 'customer') {
      const cart = await this.carts.findCustomerCart(owner.customerId);
      if (cart) await this.carts.deleteCustomerLine(cart.id, lineId);
      await this.holds.trimToCart(owner.customerId);
      return;
    }
    await this.changeGuestLines(owner, (items) =>
      items.filter((line) => line.id !== lineId),
    );
  }

  private async describeMissing(
    lines: StoredCartLine[],
    offers: Map<string, SellableOffer>,
  ): Promise<UnavailableCartLine[]> {
    const products = await this.carts.describeProducts(
      lines.map((line) => line.productId),
    );
    return lines.flatMap((line) => {
      const product = products.find((item) => item.id === line.productId);
      if (!product) return [];
      return [
        {
          id: line.id,
          productId: line.productId,
          variantId: line.variantId,
          quantity: line.quantity,
          selected: line.selected,
          name: product.name,
          slug: product.slug,
          image: product.image,
          gone: !offers.has(line.id),
        },
      ];
    });
  }

  private async priceOwner(owner: CartOwner): Promise<PricedCart> {
    const lines = await this.loadLines(owner);
    const offers = await this.carts.findOffers(lines);
    const own = await this.ownUnits(owner);
    const items: PricedCartLine[] = [];
    const missing: StoredCartLine[] = [];
    let subtotalEtb = '0.00';
    for (const line of lines) {
      const found = offers.get(line.id);
      if (!found) {
        missing.push(line);
        continue;
      }
      const offer = withOwnUnits(found, own);
      const quantity = offer.allowBackorder
        ? line.quantity
        : Math.min(line.quantity, Math.max(offer.availableQty, 0));
      if (quantity < 1) {
        missing.push(line);
        continue;
      }
      const lineTotalEtb = mulMoney(offer.unitPriceEtb, quantity);
      items.push({
        id: line.id,
        productId: line.productId,
        variantId: line.variantId,
        quantity,
        selected: line.selected,
        unitPriceEtb: offer.unitPriceEtb,
        lineTotalEtb,
        availableQty: offer.availableQty,
        name: offer.name,
        slug: offer.slug,
        brand: offer.brand,
        sku: offer.sku,
        image: offer.image,
        prepayOnly: offer.prepayOnly,
      });
      if (line.selected) subtotalEtb = addMoney(subtotalEtb, lineTotalEtb);
    }
    const selected = items.filter((item) => item.selected);
    return {
      items,
      unavailable: await this.describeMissing(missing, offers),
      subtotalEtb: toMoney(subtotalEtb),
      paymentMinutes: selected.length
        ? await this.paymentMinutes(selected.map((item) => item.productId))
        : null,
    };
  }
}

function withOwnUnits(
  offer: SellableOffer,
  own: Map<string, number>,
): SellableOffer {
  const held = own.get(stockKey(offer)) ?? 0;
  return held > 0
    ? { ...offer, availableQty: offer.availableQty + held }
    : offer;
}

function stockUnavailable(available: number): AppError {
  return new AppError(
    ErrorCode.STOCK_UNAVAILABLE,
    HttpStatus.CONFLICT,
    available > 0
      ? `Only ${available} units are available.`
      : 'This product is out of stock.',
    { availableQty: available },
  );
}

function mulMoney(amount: string, quantity: number): string {
  const normalized = toMoney(amount);
  const [whole, fraction] = normalized.split('.');
  const cents = (Number(whole) * 100 + Number(fraction)) * quantity;
  const birr = Math.floor(cents / 100);
  const rest = String(cents % 100).padStart(2, '0');
  return `${birr}.${rest}`;
}
