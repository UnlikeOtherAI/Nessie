import { z } from 'zod'

import { AgentIdSchema, OrganizationIdSchema, ThreadIdSchema } from './ids.js'
import { MessageRoleSchema } from './messaging.js'
import { NonEmptyStringSchema, TimestampSchema } from './schema-primitives.js'

export const MessageReactionRecordSchema = z.object({
  id: z.string().uuid(),
  messageId: z.string().uuid(),
  agentId: AgentIdSchema.nullish(),
  onBehalfOfUserId: z.string().uuid().nullish(),
  userId: z.string().uuid().nullish(),
  emoji: z.string(),
  createdAt: TimestampSchema,
})
export type MessageReactionRecord = z.infer<typeof MessageReactionRecordSchema>

// Embedded author identity for a user-authored message, so the feed can render
// the real sender's name + avatar without a separate lookup.
export const MessageAuthorSchema = z.object({
  id: z.string().uuid(),
  // Bound UOA authors may have no currently visible profile label. Keeping
  // the stable author id lets consumers distinguish that from no author.
  displayName: z.string().nullable(),
  avatarUrl: z.string().nullish(),
  avatarAttachmentId: z.string().uuid().nullish(),
})
export type MessageAuthor = z.infer<typeof MessageAuthorSchema>

export const ThreadMessageRecordSchema = z.object({
  id: z.string().uuid(),
  threadId: ThreadIdSchema,
  agentId: AgentIdSchema.nullish(),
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
  rootMessageId: z.string().uuid().nullish(),
  replyCount: z.number().int().nonnegative().optional(),
  unreadReplyCount: z.number().int().nonnegative().optional(),
  lastReplyAt: TimestampSchema.nullish(),
  replyParticipantIds: z.array(z.string().uuid()).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  reactions: MessageReactionRecordSchema.array().optional(),
  attachmentCount: z.number().int().nonnegative().optional(),
  restricted: z.literal(true).optional(),
  restrictedSources: z.literal(true).optional(),
  canShareStanding: z.boolean().optional(),
})
export type ThreadMessageRecord = z.infer<typeof ThreadMessageRecordSchema>

// BigInt sizes are serialized as decimal strings so large uploads survive JSON.
export const AttachmentRecordSchema = z.object({
  id: z.string().uuid(),
  organizationId: OrganizationIdSchema,
  uploaderId: z.string().uuid().optional(),
  messageId: z.string().uuid().optional(),
  knowledgePageId: z.string().uuid().optional(),
  emailMessageId: z.string().uuid().optional(),
  kind: NonEmptyStringSchema,
  mime: NonEmptyStringSchema,
  filename: NonEmptyStringSchema,
  sizeBytes: z.union([z.bigint(), z.number(), z.string()]).transform((value) => value.toString()),
  width: z.number().int().nonnegative().optional(),
  height: z.number().int().nonnegative().optional(),
  createdAt: TimestampSchema,
  hasThumbnail: z.boolean(),
  thumbnailStatus: z.enum(['pending', 'ready', 'unavailable']).optional(),
  thumbnailMime: NonEmptyStringSchema.optional(),
  thumbnailSizeBytes: z
    .union([z.bigint(), z.number(), z.string()])
    .transform((value) => value.toString())
    .optional(),
  thumbnailWidth: z.number().int().nonnegative().optional(),
  thumbnailHeight: z.number().int().nonnegative().optional(),
})
export type AttachmentRecord = z.infer<typeof AttachmentRecordSchema>
