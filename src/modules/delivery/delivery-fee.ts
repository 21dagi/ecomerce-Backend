import { fromCents, toCents } from '../../common/money/etb.js';

export type DeliveryPrices = {
  pricePerKmEtb: string;
  freeKm: number;
  startingFeeEtb: string;
  minimumFeeEtb: string;
  roundToEtb: number;
  maxKm: number;
  codMaxKm: number;
  sameDayMaxKm: number;
  laterDays: number;
  straightMarginPercent: number;
};

export interface DeliveryQuote {
  /** One decimal. The fee is worked out from exactly this number. */
  km: number;
  /** Not measured by road: a straight line plus the margin. */
  estimated: boolean;
  /** False: farther than the store delivers. */
  deliverable: boolean;
  feeEtb: string;
  codAllowed: boolean;
  /** 0 is the same day. */
  estimatedDays: number;
}

/** Counts in tenths of a km and in cents, so no float touches the money. */
export function quoteDelivery(
  distance: { meters: number; source: 'road' | 'straight' },
  prices: DeliveryPrices,
): DeliveryQuote {
  const estimated = distance.source === 'straight';
  const meters = estimated
    ? distance.meters * (1 + prices.straightMarginPercent / 100)
    : distance.meters;
  const way = Math.round(meters / 100);
  const paid = way - tenths(prices.freeKm);

  let fee = 0;
  if (paid > 0) {
    fee =
      toCents(prices.startingFeeEtb) +
      Math.round((toCents(prices.pricePerKmEtb) * paid) / 10);
  }
  fee = Math.max(fee, toCents(prices.minimumFeeEtb));
  const step = prices.roundToEtb * 100;

  return {
    km: way / 10,
    estimated,
    deliverable: way <= tenths(prices.maxKm),
    feeEtb: fromCents(Math.ceil(fee / step) * step),
    codAllowed: way <= tenths(prices.codMaxKm),
    estimatedDays: way <= tenths(prices.sameDayMaxKm) ? 0 : prices.laterDays,
  };
}

function tenths(km: number): number {
  return Math.round(km * 10);
}
