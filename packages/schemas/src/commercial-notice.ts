import { z } from 'zod'

/** Recipient-private, server-generated operational notice. Never a tariff or billing authority. */
export const CommercialNoticeSchema = z.object({
  version: z.literal(1), key: z.literal('payment_recovery'),
  category: z.enum(['seat', 'storage', 'phone', 'addon']),
  stage: z.enum(['initial', 'reminder', 'final_warning', 'restricted', 'resolved']),
  graceEndsAt: z.string().datetime(), resourceId: z.string().nullable(), recoveryPath: z.literal('/admin/billing'),
}).strict()
export type CommercialNotice = z.infer<typeof CommercialNoticeSchema>

export const hasCommercialNoticeMetadata = (metadata: unknown): boolean =>
  metadata !== null && typeof metadata === 'object' && !Array.isArray(metadata) && 'commercialNotice' in metadata

export const readCommercialNotice = (metadata: unknown): CommercialNotice | null => {
  const parsed = z.object({ commercialNotice: CommercialNoticeSchema }).safeParse(metadata)
  return parsed.success ? parsed.data.commercialNotice : null
}
