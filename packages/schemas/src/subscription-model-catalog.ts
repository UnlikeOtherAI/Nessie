import { z } from 'zod'

/** Metadata only: listings never grant access or disclose credentials. */
export const SubscriptionModelOptionSchema = z.object({
  model: z.string().min(1).max(200),
  displayName: z.string().min(1).max(200),
  description: z.string().max(1000).optional(),
  contextWindowTokens: z.number().int().positive().max(10_000_000).optional(),
  maxOutputTokens: z.number().int().positive().max(10_000_000).optional(),
  availability: z.enum(['listed', 'unverified', 'unavailable']).optional(),
  accessReason: z.string().max(500).optional(),
})
export type SubscriptionModelOption = z.infer<typeof SubscriptionModelOptionSchema>

export const SubscriptionModelCatalogSchema = z.object({
  models: SubscriptionModelOptionSchema.array(),
  source: z.enum(['live', 'documented', 'unavailable']),
  checkedAt: z.string().datetime().nullable(),
  error: z.string().max(500).nullable(),
})
export type SubscriptionModelCatalog = z.infer<typeof SubscriptionModelCatalogSchema>
