import { z } from 'zod';
import { placeKind } from '../../../database/schema/index.js';

const paging = {
  q: z.string().trim().max(80).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
};

export const ListPlacesQuery = z.object({
  ...paging,
  kind: z.enum(placeKind.enumValues).optional(),
  state: z.enum(['all', 'hidden', 'edited']).default('all'),
});
export type ListPlacesQuery = z.output<typeof ListPlacesQuery>;

export const ListMissesQuery = z.object(paging);
export type ListMissesQuery = z.output<typeof ListMissesQuery>;
