import { z } from 'zod'

/** Separate read keeps older strict campaign DTOs unchanged. */
export const NewsletterSendAuthorizationSchema = z.object({
  epochId: z.string().uuid().nullable(),
  status: z.enum(['active', 'required', 'unavailable']),
  pendingRecipients: z.number().int().nonnegative(),
  deliveryInProgress: z.boolean(),
  contentRevision: z.number().int().nonnegative(),
}).strict()
export type NewsletterSendAuthorization = z.infer<typeof NewsletterSendAuthorizationSchema>

export const NewsletterResumeRequestSchema = z.object({
  expectedEpochId: z.string().uuid().nullable(), contentRevision: z.number().int().nonnegative(),
  reviewId: z.string().uuid().optional(),
  senderConnectionId: z.string().uuid(), senderAddress: z.string().min(1).max(320),
}).strict()
export type NewsletterResumeRequest = z.infer<typeof NewsletterResumeRequestSchema>
export const NewsletterResumeProgressSchema = z.object({
  reviewId: z.string().uuid(), complete: z.boolean(), checked: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
}).strict()
export type NewsletterResumeProgress = z.infer<typeof NewsletterResumeProgressSchema>
