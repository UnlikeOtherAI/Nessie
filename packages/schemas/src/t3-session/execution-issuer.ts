import { z } from 'zod'
import { ExecutorSsoVerificationSchema } from '@nessie/executor-protocol'
import { T3ExecutionIssuerDescriptorSchema, T3ExecutionIssuerChallengeSchema } from './index.js'

// Human review contracts only. Neither a candidate descriptor nor an active
// enrollment is evidence that an original source or native execution is ready.
export const T3ExecutionEnrollmentIdSchema = z.string().regex(/^[a-f0-9]{64}$/u)
export const T3ExecutionIssuerListQuerySchema = z.object({ executorId: z.string().uuid() }).strict()
export const T3ExecutionIssuerEnrollmentInputSchema = z.object({
  offerId: T3ExecutionEnrollmentIdSchema, requestId: z.string().uuid(),
}).strict()
export const T3ExecutionIssuerApproveInputSchema = z.object({
  keyId: T3ExecutionEnrollmentIdSchema, ssoVerification: ExecutorSsoVerificationSchema,
}).strict()
export const T3ExecutionIssuerOfferSchema = z.object({
  offerId: T3ExecutionEnrollmentIdSchema, descriptor: T3ExecutionIssuerDescriptorSchema,
  expiresAt: z.string().datetime(), status: z.literal('pending'),
}).strict()
export const T3ExecutionIssuerOffersSchema = z.array(T3ExecutionIssuerOfferSchema).max(64)
export const T3ExecutionIssuerReviewSchema = z.object({
  enrollmentId: T3ExecutionEnrollmentIdSchema, keyId: T3ExecutionEnrollmentIdSchema,
  descriptor: T3ExecutionIssuerDescriptorSchema, challenge: T3ExecutionIssuerChallengeSchema,
  expiresAt: z.string().datetime(),
  status: z.enum(['pending-local', 'pending-human', 'active', 'expired', 'revoked']),
}).strict().superRefine((row, context) => {
  if (row.enrollmentId !== row.challenge.enrollmentId || row.keyId !== row.descriptor.keyId
    || row.descriptor.executorId !== row.challenge.executorId
    || row.descriptor.pairedOrigin !== row.challenge.pairedOrigin) {
    context.addIssue({ code: 'custom', message: 'Execution enrollment identity mismatch.' })
  }
})
export const T3ExecutionIssuerReviewsSchema = z.array(T3ExecutionIssuerReviewSchema).max(64)
export type T3ExecutionIssuerOffer = z.infer<typeof T3ExecutionIssuerOfferSchema>
export type T3ExecutionIssuerReview = z.infer<typeof T3ExecutionIssuerReviewSchema>
export type T3ExecutionIssuerEnrollmentInput = z.infer<typeof T3ExecutionIssuerEnrollmentInputSchema>
export type T3ExecutionIssuerApproveInput = z.infer<typeof T3ExecutionIssuerApproveInputSchema>
