import { z } from 'zod';
import { placeKind } from '../../../database/schema/index.js';

const name = z.string().trim().min(2).max(120);

/** Within Ethiopia. Swapped or mistyped numbers land outside it. */
export const LatLngFields = {
  lat: z.number().min(3).max(15),
  lng: z.number().min(32).max(49),
};

export const CreatePlaceBody = z.object({
  name,
  nameAm: z.string().trim().max(120).optional(),
  aliases: z.array(name).max(20).optional(),
  kind: z.enum(placeKind.enumValues),
  area: z.string().trim().max(120).optional(),
  ...LatLngFields,
});
export type CreatePlaceBody = z.output<typeof CreatePlaceBody>;

export const PatchPlaceBody = CreatePlaceBody.partial()
  .extend({ hidden: z.boolean().optional() })
  .refine((body) => (body.lat === undefined) === (body.lng === undefined), {
    message: 'Send lat and lng together.',
  });
export type PatchPlaceBody = z.output<typeof PatchPlaceBody>;

export const LinkMissBody = z.object({ placeId: z.uuid() });
export type LinkMissBody = z.output<typeof LinkMissBody>;
