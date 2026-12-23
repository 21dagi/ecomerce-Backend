import { z } from 'zod';

/** The authorization code from the Google Identity Services popup (`ux_mode: 'popup'`). */
export const GoogleBody = z.object({ code: z.string().min(1).max(2048) });
export type GoogleBody = z.output<typeof GoogleBody>;
