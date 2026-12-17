import { z } from 'zod'
import { UoaSessionIdentitySchema } from '@nessie/executor-protocol/access-context'
import { TaskIdSchema } from '@nessie/executor-protocol/ids'
import { NonEmptyStringSchema } from '@nessie/executor-protocol/schema-primitives'

// `knowledge.embed` queue job — enqueued in the same transaction that chunks a
// knowledge page version, consumed by the worker to fill the version's NULL
// chunk embeddings (copy-by-content-hash first, then batched provider calls).
// Idempotency key: kb-embed:<pageId>:<versionId>:<target-model/source-hash>.
export const KNOWLEDGE_EMBED_TOPIC = 'knowledge.embed'

export const KNOWLEDGE_DRAFT_FILE_CLEANUP_TOPIC = 'knowledge.draft_file_cleanup'
export const KnowledgeDraftFileCleanupSchema = z.object({
  attachmentId: z.string().uuid(),
  organizationId: z.string().uuid(),
  actorId: NonEmptyStringSchema,
  actorType: z.enum(['user', 'agent', 'service']),
})


export const KnowledgeInferenceOriginSchema = z.object({
  userId: z.string().uuid(),
  teamId: z.string().uuid(),
  agentId: z.string().uuid(),
  runId: z.string().uuid(),
  actorId: NonEmptyStringSchema,
  actorType: z.enum(['user', 'agent', 'service', 'system']),
  requestId: NonEmptyStringSchema,
  correlationId: NonEmptyStringSchema.optional(),
  systemComponent: NonEmptyStringSchema.optional(),
  /**
   * The session identity of the person whose save produced this version,
   * captured while that session existed. A job has no session, and a signing
   * deployment refuses any Ledger call without one, exactly as a scheduled
   * trigger's fire does. Optional because a persisted origin (backfill, a save
   * with no live request) has none; those embeds are skipped under signing
   * rather than signed as somebody else.
   */
  uoaIdentity: UoaSessionIdentitySchema.optional(),
})
export type KnowledgeInferenceOrigin = z.infer<
  typeof KnowledgeInferenceOriginSchema
>

export const KnowledgeEmbedJobPayloadSchema = z.object({
  draftRevision: z.number().int().nonnegative().optional(),
  organizationId: z.string().uuid(),
  pageId: z.string().uuid(),
  versionId: z.string().uuid(),
  origin: KnowledgeInferenceOriginSchema,
})
export type KnowledgeEmbedJobPayload = z.infer<typeof KnowledgeEmbedJobPayloadSchema>

// Canonical conversation indexing. The payload carries the expected content
// hash so a delayed/redelivered job can never write an embedding for an edited
// or tombstoned Message.
export const MESSAGE_EMBED_TOPIC = 'message.embed'

/**
 * Who a message's embed is done for, captured where a session exists: the
 * person's own send, or the run that replied to them. A sweep or backfill claim
 * has no session and carries no origin.
 */
export const MessageEmbedOriginSchema = z.object({
  userId: z.string().uuid(),
  uoaIdentity: UoaSessionIdentitySchema,
})
export type MessageEmbedOrigin = z.infer<typeof MessageEmbedOriginSchema>

export const MessageEmbedJobPayloadSchema = z.object({
  contentHash: z.string().regex(/^[a-f0-9]{64}$/),
  embeddingModel: NonEmptyStringSchema,
  messageId: z.string().uuid(),
  organizationId: z.string().uuid(),
  origin: MessageEmbedOriginSchema.optional(),
})
export type MessageEmbedJobPayload = z.infer<typeof MessageEmbedJobPayloadSchema>

// Canonical ticket indexing. A task's title/purpose/detail are one semantic
// document; the expected hash prevents a delayed job from projecting an older
// edit over the current ticket.
export const TASK_EMBED_TOPIC = 'task.embed'

export const TaskEmbedOriginSchema = z.object({
  userId: z.string().uuid(),
  uoaIdentity: UoaSessionIdentitySchema,
})
export type TaskEmbedOrigin = z.infer<typeof TaskEmbedOriginSchema>

export const TaskEmbedJobPayloadSchema = z.object({
  contentHash: z.string().regex(/^[a-f0-9]{64}$/),
  embeddingModel: NonEmptyStringSchema,
  organizationId: z.string().uuid(),
  origin: TaskEmbedOriginSchema.optional(),
  taskId: TaskIdSchema,
})
export type TaskEmbedJobPayload = z.infer<typeof TaskEmbedJobPayloadSchema>

// The embedding model for knowledge page chunks is not pinned here: the worker
// (chunk embedding) and the api (query embedding) both read
// `ModelClient.embeddingModel`, so the two sides agree because they resolve the
// same deployment configuration rather than because two constants happen to
// match. Width is pinned by `EMBEDDING_DIMENSIONS` (./embedding.ts).

// `knowledge.extract` queue job — enqueued whenever a file-node page (or a new
// version of one) is written, consumed by the worker to deterministically pull
// text out of the uploaded blob (plain text / pdf / docx) so file uploads
// become searchable like native documents. This job is stage 1 of the file
// pipeline: extract (this job, writes chunk rows via
// replaceKnowledgePageVersionChunks) -> chunk (same transaction) -> the
// existing knowledge.embed job (enqueued only when chunks were actually
// written) fills in the embeddings. Idempotency key:
// kb-extract:<pageId>:<versionId>.
export const KNOWLEDGE_EXTRACT_TOPIC = 'knowledge.extract'

export const KnowledgeExtractJobPayloadSchema = z.object({
  organizationId: z.string().uuid(),
  pageId: z.string().uuid(),
  versionId: z.string().uuid(),
  attachmentId: z.string().uuid(),
  origin: KnowledgeInferenceOriginSchema,
})
export type KnowledgeExtractJobPayload = z.infer<typeof KnowledgeExtractJobPayloadSchema>

// The byte cap this job obeys, and the `knowledge.transfer` topic, live in
// ./knowledge-jobs.ts — this file was already at the 500-line cap.

// `attachment.thumbnail` queue job — enqueued after an upload whose preview
// could not be produced inline at the FileService store chokepoint: PDFs
// (first-page raster), animated/exotic images, images above the metadata-strip
// buffering threshold, and orgs that opted out of stripping. The worker
// re-opens the stored bytes under a hard size cap, renders one small WebP, and
// reports it back through `fileService.setThumbnail` (which owns the storage
// write, the quota gate, and the +bytes usage event). Failure is never fatal:
// the attachment simply ends up `thumbnailStatus = 'unavailable'` and clients
// fall back to the original. Idempotency key: thumb:<attachmentId>.
export const ATTACHMENT_THUMBNAIL_TOPIC = 'attachment.thumbnail'

export const AttachmentThumbnailJobPayloadSchema = z.object({
  organizationId: z.string().uuid(),
  attachmentId: z.string().uuid(),
})
export type AttachmentThumbnailJobPayload = z.infer<typeof AttachmentThumbnailJobPayloadSchema>
