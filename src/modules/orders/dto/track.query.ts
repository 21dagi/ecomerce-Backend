import { z } from 'zod';

export const TrackQuery = z.object({
  phone: z.string().trim().min(9).max(20).optional(),
});

export type TrackQuery = z.output<typeof TrackQuery>;
