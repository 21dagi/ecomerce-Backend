import { z } from 'zod';
import {
  feedbackStatus,
  feedbackTopic,
} from '../../../database/schema/index.js';

export const ListFeedbackQuery = z.object({
  q: z.string().trim().max(80).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  status: z.enum(feedbackStatus.enumValues).optional(),
  topic: z.enum(feedbackTopic.enumValues).optional(),
  rating: z.coerce.number().int().min(1).max(5).optional(),
});
export type ListFeedbackQuery = z.output<typeof ListFeedbackQuery>;
