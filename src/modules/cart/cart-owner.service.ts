import { Injectable } from '@nestjs/common';
import type { NodeRequest, NodeResponse } from '@nestjs/platform-node';
import { SessionCookie } from '../identity/session/session-cookie.js';
import { SessionService } from '../identity/session/session.service.js';
import { CartCache } from './cart.cache.js';
import { CartRepository } from './cart.repository.js';
import type { CartOwner } from './cart.types.js';
import { GuestCartCookie } from './guest-cart.cookie.js';

@Injectable()
export class CartOwnerService {
  constructor(
    private readonly sessions: SessionService,
    private readonly sessionCookies: SessionCookie,
    private readonly guestCookies: GuestCartCookie,
    private readonly carts: CartRepository,
    private readonly cache: CartCache,
  ) {}

  /** Customer session wins. Staff cookies never own a shopper cart. */
  async resolve(
    request: NodeRequest,
    response: NodeResponse,
    options: { createGuest: boolean },
  ): Promise<CartOwner | null> {
    const customer = await this.sessions.load(
      'customer',
      this.sessionCookies.read(request, 'customer'),
    );
    if (customer) {
      return { kind: 'customer', customerId: customer.record.userId };
    }

    const existingHash = this.guestCookies.readHash(request);
    if (existingHash) {
      const guest = await this.carts.findGuestByHash(existingHash);
      if (guest) {
        await this.carts.touchGuest(guest.id);
        await this.cache.touchGuest(existingHash);
        this.guestCookies.slide(request, response);
        return { kind: 'guest', guestId: guest.id, tokenHash: existingHash };
      }
    }

    if (!options.createGuest) return null;

    const issued = this.guestCookies.issue(response);
    const guest = await this.carts.createGuest(issued.tokenHash);
    await this.cache.setGuest(issued.tokenHash, {
      guestId: guest.id,
      items: [],
    });
    return { kind: 'guest', guestId: guest.id, tokenHash: issued.tokenHash };
  }
}
