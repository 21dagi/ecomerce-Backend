import { z } from 'zod';

export const UpsertCampaignBody = z.object({
  name: z.string().trim().min(1).max(120),
  source: z.string().trim().min(1).max(80),
  medium: z.string().trim().min(1).max(80),
  code: z.string().trim().min(1).max(80),
  landing: z.string().trim().max(200).optional(),
  active: z.boolean().optional(),
});

export const PatchCampaignBody = UpsertCampaignBody.partial();

export const CampaignVisitBody = z.object({
  source: z.string().trim().max(80).optional(),
  medium: z.string().trim().max(80).optional(),
  campaign: z.string().trim().min(1).max(80),
  content: z.string().trim().max(80).optional(),
  landing: z.string().trim().max(500).optional(),
  sessionKey: z.string().trim().min(8).max(120).optional(),
});

export type UpsertCampaignBody = z.output<typeof UpsertCampaignBody>;
export type PatchCampaignBody = z.output<typeof PatchCampaignBody>;
export type CampaignVisitBody = z.output<typeof CampaignVisitBody>;
