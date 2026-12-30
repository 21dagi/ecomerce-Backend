import { z } from 'zod';

/** Ticks or unticks these lines. Without `itemIds`: the whole cart. */
export const SelectCartItemsBody = z.object({
  selected: z.boolean(),
  itemIds: z.array(z.uuid()).min(1).max(200).optional(),
});

export type SelectCartItemsBody = z.output<typeof SelectCartItemsBody>;
