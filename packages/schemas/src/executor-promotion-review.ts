import { ExecutorWorkspacePromotionRecordResponseSchema } from '@nessie/executor-protocol'
import { z } from 'zod'

/**
 * A prepared draft promotion as the person confirming it reads it: the protocol's record, and how
 * they prove themselves before it is applied.
 */
export const ExecutorWorkspacePromotionReviewSchema = ExecutorWorkspacePromotionRecordResponseSchema.extend({
  verificationMethod: z.enum(['password', 'sso_code', 'unavailable']),
})
export type ExecutorWorkspacePromotionReview = z.infer<typeof ExecutorWorkspacePromotionReviewSchema>
