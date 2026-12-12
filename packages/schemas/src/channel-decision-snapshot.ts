import { z } from 'zod'
import { AuthorizedActionContextSchema } from '@nessie/executor-protocol/access-context'

const IdentityShape = { agentId: z.string().uuid(), principalUserId: z.string().uuid().optional() }

/** Retains an abstention without producing a noisy chat notice. */
export const ChannelDecisionChoiceSchema = z.object({
  questionId: z.string(), choice: z.string(), probability: z.number().min(0).max(1),
  meetsThreshold: z.boolean(),
})
export type ChannelDecisionChoice = z.infer<typeof ChannelDecisionChoiceSchema>

/**
 * Server-owned outcome, authority and source lineage pinned to one trigger
 * message: a channel policy's, or a one-on-one room's (`policyFingerprint`
 * `ONE_ON_ONE_DECISION_FINGERPRINT`, no authorizer).
 */
export const ChannelDecisionSnapshotSchema = z.object({
  policyFingerprint: z.string(),
  authorizer: AuthorizedActionContextSchema.nullable(),
  choices: z.array(ChannelDecisionChoiceSchema).optional(),
  /**
   * Whether this message corrects the agent reply right before it, as Jev
   * judged it in this same decision: the `next_turn` outcome of the memories
   * that reply's run applied. Absent when no agent reply came right before,
   * the decision did not ask Jev, or Jev was not sure.
   */
  correctsPreviousReply: z.boolean().optional(),
  basisScopes: z.array(z.object({ scopeId: z.string().min(1), scopeType: z.string().min(1) })),
  disclosureSources: z.array(z.object({
    sourceAuthorUserId: z.string().min(1).nullable(), sourceChannelId: z.string().min(1),
  })),
  decisions: z.array(z.discriminatedUnion('action', [
    z.object({ action: z.literal('none') }),
    z.object({ action: z.literal('acknowledge'), ...IdentityShape, emoji: z.string() }),
    z.object({
      action: z.literal('reply'), ...IdentityShape,
      replyPlacement: z.enum(['thread', 'channel']).optional(),
      promptOverride: z.string().optional(), background: z.boolean().optional(),
      policyWork: z.boolean().optional(),
      // One-on-one rooms: the earlier message a reply goes back to, how it
      // points there, and whether doing the work is the whole answer.
      earlierMessageId: z.string().uuid().optional(),
      earlierReference: z.enum(['mention', 'link', 'thread']).optional(),
      acknowledgeWhenDone: z.boolean().optional(),
    }),
  ])),
})

export type ChannelDecisionSnapshot = z.infer<typeof ChannelDecisionSnapshotSchema>

/** Marks a snapshot Jev wrote for a one-on-one room rather than a channel policy. */
export const ONE_ON_ONE_DECISION_FINGERPRINT = 'one-on-one'

/**
 * `metadata.messageRef` on a one-on-one reply Jev placed in the main chat with
 * a link back to the earlier message it is about. Server-authored from the
 * pinned snapshot, never from model output; only the id travels, so a reader
 * sees the earlier message through their own feed or not at all.
 */
export const MessageRefMetadataSchema = z.object({ messageId: z.string().uuid() })
export type MessageRefMetadata = z.infer<typeof MessageRefMetadataSchema>
