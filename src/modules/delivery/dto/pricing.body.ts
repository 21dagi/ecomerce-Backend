import { z } from 'zod';
import { toMoney } from '../../../common/money/etb.js';
import { LatLngFields } from '../../locations/dto/place.body.js';

const etb = z.number().min(0).max(100_000).transform(toMoney);
const km = z
  .number()
  .min(0)
  .max(100, 'The loaded roads reach about 100 km.')
  .transform((value) => Math.round(value * 10) / 10);

export const PricingBody = z.object({
  pricePerKmEtb: etb,
  freeKm: km,
  startingFeeEtb: etb,
  minimumFeeEtb: etb,
  roundToEtb: z.number().int().min(1).max(100),
  maxKm: km.refine((value) => value >= 0.1, 'Must be at least 0.1 km.'),
  codMaxKm: km,
  sameDayMaxKm: km,
  laterDays: z.number().int().min(1).max(30),
  straightMarginPercent: z.number().int().min(0).max(100),
});
export type PricingBody = z.output<typeof PricingBody>;

/** Tries prices before they are saved. */
export const PreviewBody = z.object({
  pricing: PricingBody,
  placeIds: z.array(z.uuid()).max(20).default([]),
});
export type PreviewBody = z.output<typeof PreviewBody>;

export const OriginBody = z.object({
  name: z.string().trim().min(2).max(120),
  ...LatLngFields,
});
export type OriginBody = z.output<typeof OriginBody>;

export const SearchPlacesQuery = z.object({
  q: z.string().trim().max(80).default(''),
  page: z.coerce.number().int().min(1).max(20).default(1),
});
export type SearchPlacesQuery = z.output<typeof SearchPlacesQuery>;

export const NotFoundBody = z.object({ q: z.string().trim().min(1).max(80) });
export type NotFoundBody = z.output<typeof NotFoundBody>;
