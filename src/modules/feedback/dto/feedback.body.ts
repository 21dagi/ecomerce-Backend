import { z } from 'zod';
import {
  feedbackStatus,
  feedbackTopic,
} from '../../../database/schema/index.js';

export const CreateFeedbackBody = z.object({
  rating: z.number().int().min(1).max(5),
  topic: z.enum(feedbackTopic.enumValues),
  message: z.string().trim().min(3).max(2000),
  /** To be called back. */
  phone: z.string().trim().max(20).optional(),
  /** From `POST /me/feedback/photos`. */
  photoId: z.uuid().optional(),
  /** Where it was sent from. Search text and tokens in the address are cut. */
  page: z
    .string()
    .max(2000)
    .regex(/^\/(?!\/)/)
    .transform((path) => path.replace(/[?#].*$/s, '').slice(0, 200))
    .optional(),
  /** A field people cannot see. Only a bot fills it in. */
  website: z.string().max(2000).optional(),
});
export type CreateFeedbackBody = z.output<typeof CreateFeedbackBody>;

export const StartPhotoBody = z.object({
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  byteSize: z.number().int().positive().max(5_000_000),
});
export type StartPhotoBody = z.output<typeof StartPhotoBody>;

export const PatchFeedbackBody = z
  .object({
    status: z.enum(feedbackStatus.enumValues).optional(),
    note: z.string().trim().max(2000).optional(),
  })
  .refine((body) => body.status !== undefined || body.note !== undefined, {
    message: 'Send a status or a note.',
  });
export type PatchFeedbackBody = z.output<typeof PatchFeedbackBody>;
