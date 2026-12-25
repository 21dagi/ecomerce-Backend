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
};

export type PricedCart = {
  items: PricedCartLine[];
  subtotalEtb: string;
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
};
