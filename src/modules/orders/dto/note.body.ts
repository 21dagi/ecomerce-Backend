import { z } from 'zod';

export const NoteBody = z.object({
  text: z.string().trim().min(1).max(1000),
});

export type NoteBody = z.output<typeof NoteBody>;
