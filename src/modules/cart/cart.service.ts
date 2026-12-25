import { HttpStatus, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { NodeRequest, NodeResponse } from '@nestjs/platform-node';
import { AppError } from '../../common/errors/app-error.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import { addMoney, toMoney } from '../../common/money/etb.js';
import { CartCache } from './cart.cache.js';
import { CartOwnerService } from './cart-owner.service.js';
import { CartRepository } from './cart.repository.js';
import type {
  CartOwner,
  PricedCart,
  PricedCartLine,
  SellableOffer,
  StoredCartLine,
} from './cart.types.js';
import type { AddCartItemBody } from './dto/add-cart-item.body.js';
import type { PatchCartItemBody } from './dto/patch-cart-item.body.js';
import { GuestCartCookie } from './guest-cart.cookie.js';

const EMPTY_CART: PricedCart = { items: [], subtotalEtb: '0.00' };

@Injectable()
export class CartService {
  constructor(
    private readonly owners: CartOwnerService,
    private readonly carts: CartRepository,
    private readonly cache: CartCache,
    private readonly guestCookies: GuestCartCookie,
  ) {}

  async get(
    request: NodeRequest,
    response: NodeResponse,
  ): Promise<PricedCart> {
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
    const offer = await this.requireOffer(body.productId, body.variantId ?? null);
    const lines = await this.loadLines(owner);
    const existing = lines.find(
      (line) =>
        line.productId === body.productId &&
        line.variantId === (body.variantId ?? null),
    );
    const nextQty = (existing?.quantity ?? 0) + body.quantity;
    this.assertStock(offer, nextQty);
    if (existing) {
      await this.writeQuantity(owner, existing.id, nextQty);
    } else {
      await this.insertLine(owner, {
        id: randomUUID(),
        productId: body.productId,
        variantId: body.variantId ?? null,
        quantity: nextQty,
      });
    }
    return this.priceOwner(owner, true);
  }

  async patch(
    request: NodeRequest,
    response: NodeResponse,
    lineId: string,
    body: PatchCartItemBody,
  ): Promise<PricedCart> {
    const owner = await this.requireOwner(request, response);
    const line = (await this.loadLines(owner)).find((item) => item.id === lineId);
    if (!line) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        'That cart line was not found.',
      );
    }
    if (body.quantity === 0) {
      await this.deleteLine(owner, lineId);
      return this.priceOwner(owner, true);
    }
    const offer = await this.requireOffer(line.productId, line.variantId);
    this.assertStock(offer, body.quantity);
    await this.writeQuantity(owner, lineId, body.quantity);
    return this.priceOwner(owner, true);
  }

  async remove(
    request: NodeRequest,
    response: NodeResponse,
    lineId: string,
  ): Promise<PricedCart> {
    const owner = await this.requireOwner(request, response);
    await this.deleteLine(owner, lineId);
    return this.priceOwner(owner, true);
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
      await this.cache.invalidateCustomer(owner.customerId);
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

  async storedLines(owner: CartOwner): Promise<StoredCartLine[]> {
    return this.loadLines(owner);
  }

  async pricedForOwner(owner: CartOwner): Promise<PricedCart> {
    return this.priceOwner(owner, true);
  }

  async clearCustomer(customerId: string): Promise<void> {
    const cart = await this.carts.findCustomerCart(customerId);
    if (cart) await this.carts.clearCustomerCart(cart.id);
    await this.cache.invalidateCustomer(customerId);
  }

  async clearOwner(owner: CartOwner): Promise<void> {
    if (owner.kind === 'customer') {
      await this.clearCustomer(owner.customerId);
      return;
    }
    await this.cache.setGuest(owner.tokenHash, {
      guestId: owner.guestId,
      items: [],
    });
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
        await this.carts.updateCustomerLine(match.id, merged);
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
        });
      }
    }
    await this.cache.invalidateCustomer(customerId);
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
    if (!found.offer.allowBackorder && found.offer.availableQty < 1) {
      throw stockUnavailable(found.offer.availableQty);
    }
    return found.offer;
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
    const record = await this.cache.getGuest(owner.tokenHash);
    return record?.items ?? [];
  }

  private async insertLine(owner: CartOwner, line: StoredCartLine) {
    if (owner.kind === 'customer') {
      const cart = await this.carts.getOrCreateCustomerCart(owner.customerId);
      await this.carts.insertCustomerLine(cart.id, {
        productId: line.productId,
        variantId: line.variantId,
        quantity: line.quantity,
      });
      await this.cache.invalidateCustomer(owner.customerId);
      return;
    }
    const record = (await this.cache.getGuest(owner.tokenHash)) ?? {
      guestId: owner.guestId,
      items: [],
    };
    record.items.push(line);
    await this.cache.setGuest(owner.tokenHash, record);
  }

  private async writeQuantity(
    owner: CartOwner,
    lineId: string,
    quantity: number,
  ) {
    if (owner.kind === 'customer') {
      await this.carts.updateCustomerLine(lineId, quantity);
      await this.cache.invalidateCustomer(owner.customerId);
      return;
    }
    const record = await this.cache.getGuest(owner.tokenHash);
    if (!record) return;
    record.items = record.items.map((line) =>
      line.id === lineId ? { ...line, quantity } : line,
    );
    await this.cache.setGuest(owner.tokenHash, record);
  }

  private async deleteLine(owner: CartOwner, lineId: string) {
    if (owner.kind === 'customer') {
      const cart = await this.carts.findCustomerCart(owner.customerId);
      if (cart) await this.carts.deleteCustomerLine(cart.id, lineId);
      await this.cache.invalidateCustomer(owner.customerId);
      return;
    }
    const record = await this.cache.getGuest(owner.tokenHash);
    if (!record) return;
    record.items = record.items.filter((line) => line.id !== lineId);
    await this.cache.setGuest(owner.tokenHash, record);
  }

  private async priceOwner(
    owner: CartOwner,
    skipCache = false,
  ): Promise<PricedCart> {
    if (owner.kind === 'customer' && !skipCache) {
      const cached = await this.cache.getCustomerPriced(owner.customerId);
      if (cached) return cached;
    }
    const lines = await this.loadLines(owner);
    const offers = await this.carts.findOffers(lines);
    const items: PricedCartLine[] = [];
    let subtotalEtb = '0.00';
    for (const line of lines) {
      const offer = offers.get(line.id);
      if (!offer) continue;
      const quantity = offer.allowBackorder
        ? line.quantity
        : Math.min(line.quantity, Math.max(offer.availableQty, 0));
      if (quantity < 1) continue;
      const lineTotalEtb = mulMoney(offer.unitPriceEtb, quantity);
      items.push({
        id: line.id,
        productId: line.productId,
        variantId: line.variantId,
        quantity,
        unitPriceEtb: offer.unitPriceEtb,
        lineTotalEtb,
        availableQty: offer.availableQty,
        name: offer.name,
        slug: offer.slug,
        brand: offer.brand,
        sku: offer.sku,
        image: offer.image,
      });
      subtotalEtb = addMoney(subtotalEtb, lineTotalEtb);
    }
    const priced = { items, subtotalEtb: toMoney(subtotalEtb) };
    if (owner.kind === 'customer') {
      await this.cache.setCustomerPriced(owner.customerId, priced);
    }
    return priced;
  }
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
