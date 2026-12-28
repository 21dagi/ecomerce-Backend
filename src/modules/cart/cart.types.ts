export type CartOwner =
  | { kind: 'customer'; customerId: string }
  | { kind: 'guest'; guestId: string; tokenHash: string };

export type StoredCartLine = {
  id: string;
  productId: string;
  variantId: string | null;
  quantity: number;
};

export type GuestCartRecord = {
  guestId: string;
  items: StoredCartLine[];
};

export type PricedCartLine = {
  id: string;
  productId: string;
  variantId: string | null;
  quantity: number;
  unitPriceEtb: string;
  lineTotalEtb: string;
  availableQty: number;
  name: string;
  slug: string;
  brand: string;
  sku: string;
  image: string;
  /** True: this line cannot be paid on delivery. */
  prepayOnly: boolean;
};

/** In the cart, but it cannot be bought at the moment. Not part of the total. */
export type UnavailableCartLine = {
  id: string;
  productId: string;
  variantId: string | null;
  quantity: number;
  name: string;
  slug: string;
  image: string;
  /** True: no longer sold. False: sold out or held by other customers. */
  gone: boolean;
};

export type PricedCart = {
  items: PricedCartLine[];
  unavailable: UnavailableCartLine[];
  subtotalEtb: string;
  /** Time an order of this cart would get. Null when the cart is empty. */
  paymentMinutes: number | null;
};

export type SellableOffer = {
  productId: string;
  variantId: string | null;
  name: string;
  slug: string;
  brand: string;
  sku: string;
  image: string;
  unitPriceEtb: string;
  availableQty: number;
  allowBackorder: boolean;
  prepayOnly: boolean;
};
