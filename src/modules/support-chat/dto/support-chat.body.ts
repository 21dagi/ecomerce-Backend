import { z } from 'zod';

export const SupportChatMessageBody = z.object({
  body: z.string().trim().min(1).max(2000),
});

export type SupportChatMessageBody = z.output<typeof SupportChatMessageBody>;
