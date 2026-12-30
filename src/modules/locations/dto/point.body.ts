import { z } from 'zod';
import { LatLngFields } from './place.body.js';

/** About one metre. A phone is never more exact, and answers can be reused. */
const rounded = (value: number) => Math.round(value * 100_000) / 100_000;

/** A point on the map instead of a place from the list, like a phone's location. */
export const PointBody = z.object({
  lat: LatLngFields.lat.transform(rounded),
  lng: LatLngFields.lng.transform(rounded),
});
export type PointBody = z.output<typeof PointBody>;
