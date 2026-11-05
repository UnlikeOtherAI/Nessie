import { z } from 'zod'

import { EXECUTOR_IMAGE_MIME_TYPES, EXECUTOR_RESULT_IMAGE_MAX_BYTES, EXECUTOR_RESULT_IMAGE_MAXIMUM,
  EXECUTOR_RESULT_IMAGES_TOTAL_MAX_BYTES } from '@nessie/executor-protocol/executor-attachments'
import { TASK_COMMENT_MAX_CHARS } from './task-comments.js'

export const TICKET_PUBLICATION_FILE_MAX = EXECUTOR_RESULT_IMAGE_MAXIMUM
export const TICKET_PUBLICATION_TOTAL_BYTES_MAX = EXECUTOR_RESULT_IMAGES_TOTAL_MAX_BYTES

export const TicketPublicationFileSchema = z.object({
  originalId: z.string().uuid(),
  attachmentId: z.string().uuid(),
  filename: z.string().min(1).max(255),
  mime: z.enum(EXECUTOR_IMAGE_MIME_TYPES),
  sizeBytes: z.number().int().positive().max(EXECUTOR_RESULT_IMAGE_MAX_BYTES),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
}).strict()
export type TicketPublicationFile = z.infer<typeof TicketPublicationFileSchema>

/** Server-frozen arguments. None of the destination or provenance fields are model authority. */
export const FrozenTicketCommentPublicationSchema = z.object({
  publicationId: z.string().uuid(),
  ticketId: z.string().uuid(),
  body: z.string().trim().min(1).max(TASK_COMMENT_MAX_CHARS),
  awaitsAnswer: z.boolean(),
  ownerUserId: z.string().uuid(),
  organizationId: z.string().uuid(),
  teamId: z.string().uuid(),
  projectId: z.string().uuid(),
  boardId: z.string().uuid(),
  agentId: z.string().uuid(),
  runId: z.string().uuid(),
  threadId: z.string().uuid(),
  ticketWorkId: z.string().uuid(),
  triggerId: z.string().uuid(),
  sourceId: z.string().uuid(),
  connectionId: z.string().uuid(),
  connectionAuthorityEpochId: z.string().uuid().optional(),
  provider: z.literal('linear'),
  externalIssueId: z.string().min(1).max(255),
  destinationHash: z.string().regex(/^[a-f0-9]{64}$/),
  basisHash: z.string().regex(/^[a-f0-9]{64}$/),
  basis: z.array(z.object({ scopeType: z.string().min(1), scopeId: z.string().min(1) }).strict()).max(1024),
  privateSources: z.array(z.object({ sourceChannelId: z.string().uuid(),
    sourceAuthorUserId: z.string().uuid().nullable() }).strict()).max(1024),
  files: z.array(TicketPublicationFileSchema).max(TICKET_PUBLICATION_FILE_MAX),
}).strict().superRefine((value, context) => {
  if (new Set(value.files.map((file) => file.attachmentId)).size !== value.files.length
    || new Set(value.files.map((file) => file.originalId)).size !== value.files.length
    || value.files.reduce((sum, file) => sum + file.sizeBytes, 0) > TICKET_PUBLICATION_TOTAL_BYTES_MAX) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'Invalid screenshot set.' })
  }
})
export type FrozenTicketCommentPublication = z.infer<typeof FrozenTicketCommentPublicationSchema>

/** Owner-only card data. It contains no executor URL, original artifact id, or private run metadata. */
export const TicketCommentPublicationPreviewSchema = z.object({
  approvalId: z.string().uuid(),
  body: z.string(),
  awaitsAnswer: z.boolean(),
  destination: z.object({ ticketTitle: z.string(), externalKey: z.string().nullable(), provider: z.literal('linear') }),
  expiresAt: z.string().datetime(),
  state: z.enum(['pending', 'approved', 'rejected', 'unknown', 'completed']),
  files: z.array(z.object({
    id: z.string().uuid(), filename: z.string(), mime: z.string(), sizeBytes: z.number().int(), previewPath: z.string(),
    inline: z.boolean(),
  }).strict()),
}).strict()
export type TicketCommentPublicationPreview = z.infer<typeof TicketCommentPublicationPreviewSchema>
