import { z } from 'zod'

import { MessageEmbedOriginSchema } from './jobs.js'
import { NonEmptyStringSchema } from '@nessie/executor-protocol/schema-primitives'

// Contact identities' two background jobs
// (docs/plans/2026-09-28-comms/contact-identities/suggestions.md §6).
//
// `comms.contact_name_embed` projects one identity's sender name into the
// shortlist index; it is claimed in the transaction that wrote the name, and
// once its vector is written it enqueues `comms.contact_judge` with the same
// origin. The judge walks that identity's shortlist and asks the utility model
// about each pair it has not answered before.
export const COMMS_CONTACT_NAME_EMBED_TOPIC = 'comms.contact_name_embed'
export const COMMS_CONTACT_JUDGE_TOPIC = 'comms.contact_judge'

/**
 * Who the work is done for and their session's UOA identity, captured where a
 * session exists: a person's manual sync, or the viewer whose read asked for
 * it. A sweep-driven sync has none; a signing deployment then asks nothing and
 * the next viewer's read enqueues the job again with theirs.
 */
export const CommsContactJobOriginSchema = MessageEmbedOriginSchema
export type CommsContactJobOrigin = z.infer<typeof CommsContactJobOriginSchema>

export const CommsContactNameEmbedJobPayloadSchema = z.object({
  organizationId: z.string().uuid(),
  teamId: z.string().uuid(),
  identityId: z.string().uuid(),
  contentHash: z.string().regex(/^[a-f0-9]{64}$/),
  /**
   * The claimer's model. Absent when the claimer — the worker's sweep-driven
   * sync — has no model client of its own; the worker then embeds with its
   * deployment model.
   */
  embeddingModel: NonEmptyStringSchema.optional(),
  origin: CommsContactJobOriginSchema.optional(),
}).strict()
export type CommsContactNameEmbedJobPayload = z.infer<typeof CommsContactNameEmbedJobPayloadSchema>

export const CommsContactJudgeJobPayloadSchema = z.object({
  organizationId: z.string().uuid(),
  teamId: z.string().uuid(),
  identityId: z.string().uuid(),
  origin: CommsContactJobOriginSchema.optional(),
}).strict()
export type CommsContactJudgeJobPayload = z.infer<typeof CommsContactJudgeJobPayloadSchema>

/**
 * Queue idempotency keys. A job with an origin carries the origin's user in its
 * key: a job that ran without one (a sweep's, on a signing deployment) asked
 * nothing, so a viewer's later request must not be swallowed by its key.
 */
export const commsContactNameEmbedJobKey = (input: {
  identityId: string
  contentHash: string
  embeddingModel: string | null
  originUserId?: string | undefined
}): string => [
  'comms-name-embed', input.identityId, input.contentHash, input.embeddingModel ?? 'deployment',
  ...(input.originUserId ? ['u', input.originUserId] : []),
].join(':')

export const commsContactJudgeJobKey = (input: {
  identityId: string
  contentHash: string
  originUserId?: string | undefined
}): string => [
  'comms-contact-judge', input.identityId, input.contentHash,
  ...(input.originUserId ? ['u', input.originUserId] : []),
].join(':')
