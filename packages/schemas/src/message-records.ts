import { z } from 'zod'
import { AgentIdSchema, ThreadIdSchema } from './ids.js'
import { MessageRoleSchema } from './messaging.js'
import { TimestampSchema } from './schema-primitives.js'

export const ThreadMessageReactionRecordSchema = z.object({
  id: z.string().uuid(),
  messageId: z.string().uuid(),
  agentId: AgentIdSchema.nullish(),
  onBehalfOfUserId: z.string().uuid().nullish(),
  userId: z.string().uuid().nullish(),
  emoji: z.string(),
  createdAt: TimestampSchema,
})
export type ThreadMessageReactionRecord = z.infer<typeof ThreadMessageReactionRecordSchema>

// Embedded author identity for a user-authored message, so the feed can render
// the real sender's name + avatar without a separate lookup. Absent for
// assistant/system messages (resolved via agentMap / a literal label instead).
export const MessageAuthorSchema = z.object({
  id: z.string().uuid(),
  displayName: z.string(),
  avatarUrl: z.string().nullish(),
  avatarAttachmentId: z.string().uuid().nullish(),
})
export type MessageAuthor = z.infer<typeof MessageAuthorSchema>

export const ThreadMessageRecordSchema = z.object({
  id: z.string().uuid(),
  threadId: ThreadIdSchema,
  agentId: AgentIdSchema.nullish(),
  // PA-presence owner for an assistant reply in a shared channel. The client
  // renders this structural identity in the follow-up display slice.
  onBehalfOfUserId: z.string().uuid().nullish(),
  userId: z.string().uuid().nullish(),
  author: MessageAuthorSchema.nullish(),
  role: MessageRoleSchema,
  content: z.string(),
  createdAt: TimestampSchema,
  editedAt: TimestampSchema.nullish(),
  deletedAt: TimestampSchema.nullish(),
  isAnnouncement: z.boolean().optional(),
  requiresConfirmation: z.boolean().optional(),
  // Message-level reply threads (#233): set on replies (id of the top-level
  // root they belong to); the metadata fields are materialized on roots.
  rootMessageId: z.string().uuid().nullish(),
  replyCount: z.number().int().nonnegative().optional(),
  unreadReplyCount: z.number().int().nonnegative().optional(),
  lastReplyAt: TimestampSchema.nullish(),
  replyParticipantIds: z.array(z.string().uuid()).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  reactions: ThreadMessageReactionRecordSchema.array().optional(),
  // How many files this message carries. Lets the feed skip the per-message
  // attachment fetch entirely for the (overwhelming) majority that carry none.
  // Absent when a producer could not determine it — clients must then fetch,
  // so an attachment is never silently hidden.
  attachmentCount: z.number().int().nonnegative().optional(),
  // Set when this message drew on sources the caller cannot reach. The row is
  // still returned — with empty content — so the client renders a placeholder
  // rather than an unexplained gap in the conversation. Absent means readable.
  restricted: z.literal(true).optional(),
  // Set when this message drew on restricted sources AND the caller can reach
  // them — so they read it normally, and they are the person who can share it.
  // The two flags are mutually exclusive by construction: being withheld means
  // failing the basis, and failing the basis means you cannot grant it.
  restrictedSources: z.literal(true).optional(),
  // Whether a standing rule may be offered for this message's sources. False
  // for private material, which is shareable one reply at a time only.
  canShareStanding: z.boolean().optional(),
})
export type ThreadMessageRecord = z.infer<typeof ThreadMessageRecordSchema>

