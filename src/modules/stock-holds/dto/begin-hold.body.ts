import { z } from 'zod';

export const BeginHoldBody = z.object({
  /**
   * Lower the cart to what is still available and hold that. Without it a
   * short item is refused, so a quantity never changes behind the buyer's back.
   */
  acceptAvailable: z.boolean().default(false),
});

export type BeginHoldBody = z.output<typeof BeginHoldBody>;
