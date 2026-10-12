import { z } from 'zod'

/** Server-authored expiry evidence, rendered in the viewer's interface language. */
export const LocalInferenceExpiryCodeSchema = z.enum([
  'receipt_missing', 'connection_lost', 'pickup_deadline', 'generation_deadline',
])
export type LocalInferenceExpiryCode = z.infer<typeof LocalInferenceExpiryCodeSchema>

const NoticeSchema = z.object({
  localInferenceExpiry: z.object({ code: LocalInferenceExpiryCodeSchema }),
})

export const readLocalInferenceExpiryCode = (metadata: unknown): LocalInferenceExpiryCode | null => {
  const parsed = NoticeSchema.safeParse(metadata)
  return parsed.success ? parsed.data.localInferenceExpiry.code : null
}
