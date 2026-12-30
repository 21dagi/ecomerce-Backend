import { sql } from 'drizzle-orm';
import { check, index, smallint, text, uuid } from 'drizzle-orm/pg-core';
import { createdAt, id, timestamptz, updatedAt } from './_columns.js';
import { table } from './_table.js';
import { feedbackStatus, feedbackTopic } from './enums.js';
import { customers, staffUsers } from './identity.schema.js';
import { mediaFiles } from './operations.schema.js';

// docs/db/08-reviews-search-recommendations.md (customer feedback).

/** What customers think of the store. Only staff see it. */
export const customerFeedback = table(
  'customer_feedback',
  {
    id: id(),
    /** Null for a visitor who was not signed in. */
    customerId: uuid().references(() => customers.id, {
      onDelete: 'set null',
    }),
    /** Given in the form, to be called back. */
    phone: text(),
    rating: smallint().notNull(),
    topic: feedbackTopic().notNull(),
    message: text().notNull(),
    /** The page it was sent from, without its query string. */
    pagePath: text(),
    /** A private file. Staff open it through a signed link. */
    photoMediaId: uuid().references(() => mediaFiles.id),
    status: feedbackStatus().notNull().default('new'),
    staffNote: text(),
    /** The last staff member who changed the status or the note. */
    handledBy: uuid().references(() => staffUsers.id),
    resolvedAt: timestamptz(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index().on(t.status, t.createdAt),
    index().on(t.createdAt),
    index().on(t.customerId),
    index().on(t.photoMediaId),
    check('customer_feedback_rating_check', sql`${t.rating} between 1 and 5`),
  ],
);
