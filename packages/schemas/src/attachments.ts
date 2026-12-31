import { z } from 'zod'
import { OrganizationIdSchema } from '@nessie/executor-protocol/ids'
import { NonEmptyStringSchema, TimestampSchema } from '@nessie/executor-protocol/schema-primitives'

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
  // Cheap preview served from GET /api/attachments/:id/thumbnail. Present only
  // once one exists; clients fall back to the original (or a download chip)
  // when it is absent — including for every attachment stored before this
  // existed, which is never backfilled. `thumbnailSizeBytes` is a BigInt
  // column, serialized as a decimal string like `sizeBytes`.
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

/**
 * One file of a conversation, as its Files tab lists it: the stored file, the
 * message it was sent with and that message's thread. `messageId` is always
 * set here, which is what the shared viewer reads to offer Save to Docs.
 */
export const ChannelFileRecordSchema = AttachmentRecordSchema.extend({
  messageId: z.string().uuid(),
  threadId: z.string().uuid(),
  // Older servers send only the identifiers. Never derive an author from the uploader.
  source: z.object({
    authorName: z.string().nullable(),
    threadTitle: z.string().nullable(),
    sentAt: TimestampSchema,
    rootMessageId: z.string().uuid().nullable(),
  }).optional(),
})
export type ChannelFileRecord = z.infer<typeof ChannelFileRecordSchema>

export const SaveChatAttachmentToDocsBodySchema = z.object({
  spaceId: z.string().uuid(),
  parentPageId: z.string().uuid().nullable().default(null),
  key: z.string().uuid(),
})
export type SaveChatAttachmentToDocsBody = z.infer<typeof SaveChatAttachmentToDocsBodySchema>

export const SavedChatAttachmentDocumentSchema = z.object({
  pageId: z.string().uuid(),
  spaceId: z.string().uuid(),
  path: z.string(),
})
export type SavedChatAttachmentDocument = z.infer<typeof SavedChatAttachmentDocumentSchema>
