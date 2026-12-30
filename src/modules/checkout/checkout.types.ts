import type { PaymentTiming } from '../payments/payment-session.js';

export type CheckoutResult = {
  orderNumber: string;
  txRef: string;
  checkoutUrl: string;
  totalEtb: string;
  paymentStatus: string;
  paymentMethod: 'CHAPA' | 'TELEBIRR' | 'CBE' | 'BANK_TRANSFER' | 'COD';
  paymentTiming: PaymentTiming;
  paymentDueAt: string | null;
  paymentSecondsLeft: number | null;
};

export type CheckoutLine = {
  productId: string;
  variantId: string | null;
  quantity: number;
  name: string;
  variantName: string | null;
  sku: string;
  unitPriceEtb: string;
  compareEtb: string;
  lineTotalEtb: string;
  allowBackorder: boolean;
  prepayOnly: boolean;
  refundable: boolean;
};
