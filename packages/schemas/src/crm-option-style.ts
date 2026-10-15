import { z } from 'zod'

/** Product presentation keyed to CRM choices; names and values stay in the CRM. */
export const LIFECYCLE_STAGE_ICONS = [
  'signpost', 'flag', 'star', 'user', 'users', 'handshake', 'heart', 'check',
  'circle-check', 'bolt', 'seedling', 'trophy', 'briefcase', 'clock', 'archive', 'tag',
] as const
export const CrmOptionStyleSchema = z.object({
  icon: z.enum(LIFECYCLE_STAGE_ICONS).optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).transform((value) => value.toLowerCase()).optional(),
})
export const isLifecycleField = (key: string): boolean =>
  key === 'lifecycle_stage' || key === 'lifecyclestage'
