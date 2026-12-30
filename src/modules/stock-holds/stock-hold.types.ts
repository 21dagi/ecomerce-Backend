import type { StockLine } from './stock-hold.rules.js';

export type HeldItem = StockLine & {
  name: string;
  variantName: string | null;
  slug: string;
  image: string;
};

/** What a customer has on hold while they finish checkout. */
export type CheckoutHold = {
  expiresAt: string;
  secondsLeft: number;
  /** Set when the hold is for "Buy now" and not for the cart. */
  buyNow: StockLine | null;
  items: HeldItem[];
};

/** An item that cannot be held in the wanted quantity, and why. */
export type StockShortage = {
  productId: string;
  variantId: string | null;
  name: string;
  requestedQty: number;
  /** Units this customer can still get, counting the ones they hold. */
  availableQty: number;
  /** The product is no longer sold at all. */
  gone: boolean;
  /** Another customer has units that come back if they do not finish. */
  heldByOthers: boolean;
  /** The first moment such units can come back. Null when it is not known. */
  mayReturnAt: string | null;
  /** The customer's own unfinished order that has the units. */
  yourOrderNumber: string | null;
};

export type HoldResult = { hold: CheckoutHold | null };

export type OrderHoldLine = StockLine & {
  orderItemId: string;
  name: string;
  allowBackorder: boolean;
};
