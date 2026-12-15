import { z } from 'zod'

import { UoaSessionIdentitySchema } from '@nessie/executor-protocol/access-context'
import { NonEmptyStringSchema } from '@nessie/executor-protocol/schema-primitives'

// A conversation's short title (docs/standards/reply-threads.md → "Titles").
// The first thing a person says in a conversation names it at once with its
// own first line; this job then asks the shared model for a short name and
// replaces that interim title only while it still stands — a rename in the
// meantime wins. Enqueued in the transaction that commits the message, so the
// job exists exactly when the message does. Idempotency key:
// conversation.title:<messageId>.
export const CONVERSATION_TITLE_TOPIC = 'conversation.title'

export const ConversationTitleJobPayloadSchema = z.object({
  /** Stable author reference is independent of an optional UOA billing session. */
  requestingUserId: z.string().uuid().optional(),
  /** Trusted send-time disposition; absence/unknown never authorizes optional deployment inference. */
  sourceAtSend: z.enum(['deployment', 'omit', 'unknown']).optional(),
  organizationId: z.string().uuid(),
  threadId: z.string().uuid(),
  /** The message the title is made from: the first one that said something. */
  messageId: z.string().uuid(),
  /** The interim title that message gave the conversation; the swap's guard. */
  interimTitle: NonEmptyStringSchema,
  /**
   * Who the title is made for and their session's UOA identity, which a
   * deployment that signs every Ledger call cannot call the model without.
   */
  origin: z.object({
    userId: z.string().uuid(),
    uoaIdentity: UoaSessionIdentitySchema,
  }).optional(),
})
export type ConversationTitleJobPayload = z.infer<typeof ConversationTitleJobPayloadSchema>
