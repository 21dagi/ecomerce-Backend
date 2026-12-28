import { sql } from 'drizzle-orm';
import { check, index, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { createdAt, id, timestamptz, updatedAt } from './_columns.js';
import { table } from './_table.js';
import { customers, staffUsers } from './identity.schema.js';

/** One support conversation per guest cookie or signed-in customer. */
export const supportChatThreads = table(
  'support_chat_threads',
  {
    id: id(),
    customerId: uuid().references(() => customers.id, {
      onDelete: 'set null',
    }),
    displayName: text().notNull().default('Guest'),
    lastMessageAt: timestamptz().notNull().defaultNow(),
    /** Messages up to here were seen. Later ones count as unread. */
    staffReadAt: timestamptz(),
    customerReadAt: timestamptz(),
    /** Set while the customer may not write to support. */
    blockedAt: timestamptz(),
    blockedBy: uuid().references(() => staffUsers.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('support_chat_threads_customer_key')
      .on(t.customerId)
      .where(sql`${t.customerId} is not null`),
    index('support_chat_threads_last_message_idx').on(t.lastMessageAt),
  ],
);

export const supportChatMessages = table(
  'support_chat_messages',
  {
    id: id(),
    threadId: uuid()
      .notNull()
      .references(() => supportChatThreads.id, { onDelete: 'cascade' }),
    sender: text().notNull(),
    body: text().notNull(),
    staffUserId: uuid().references(() => staffUsers.id, {
      onDelete: 'set null',
    }),
    createdAt: createdAt(),
  },
  (t) => [
    index('support_chat_messages_thread_created_idx').on(t.threadId, t.createdAt),
    check(
      'support_chat_messages_sender_check',
      sql`${t.sender} in ('customer', 'staff')`,
    ),
    check(
      'support_chat_messages_body_check',
      sql`char_length(${t.body}) between 1 and 2000`,
    ),
  ],
);
