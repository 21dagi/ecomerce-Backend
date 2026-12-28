import { z } from 'zod';

export const SupportChatMessageBody = z.object({
  body: z.string().trim().min(1).max(2000),
});
export type SupportChatMessageBody = z.output<typeof SupportChatMessageBody>;

/** The last message that was on screen. Later ones stay unread. */
export const SupportChatReadBody = z.object({ messageId: z.uuid() });
export type SupportChatReadBody = z.output<typeof SupportChatReadBody>;

export const SupportChatListQuery = z.object({
  view: z.enum(['inbox', 'blocked']).default('inbox'),
  q: z.string().trim().max(120).optional(),
});
export type SupportChatListQuery = z.output<typeof SupportChatListQuery>;
