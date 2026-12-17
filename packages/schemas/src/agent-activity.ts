import { AgentMessageNoticeSchema } from './agent-run-notice.js'
import { z } from 'zod'

import { AgentIdSchema, RunIdSchema, TaskIdSchema, ThreadIdSchema } from '@nessie/executor-protocol/ids'
import { AgentStatusSchema, RunStatusSchema } from './lifecycle.js'
import { MessageRoleSchema } from '@nessie/executor-protocol/messaging'
import { NonEmptyStringSchema, TimestampSchema } from '@nessie/executor-protocol/schema-primitives'

/**
 * One image a tool call returned, as a person reads the call: the attachment
 * that holds it, never its bytes. Today these are an executor command's images
 * — a local program's screenshots, kept through `FileService`
 * (docs/standards/file-storage.md) — served by the ordinary attachment routes
 * to whoever `canAccessAttachment` admits, and listed only for such a viewer.
 * `byteLength` is the image as the program returned it; `hasThumbnail` says
 * whether the thumbnail route has a preview yet, else a surface paints the
 * original.
 */
export const ToolCallAttachmentSchema = z.object({
  attachmentId: z.string().uuid(),
  byteLength: z.number().int().positive(),
  filename: NonEmptyStringSchema,
  hasThumbnail: z.boolean(),
  mimeType: NonEmptyStringSchema,
})
export type ToolCallAttachment = z.infer<typeof ToolCallAttachmentSchema>

// `id` and `attachments` arrived with the screenshots. Until every API that
// answers these reads sends them, an entry without them still parses: no
// id (a surface keys the entry another way) and no images.
export const ToolCallEntrySchema = z.object({
  id: z.string().uuid().optional(),
  toolName: NonEmptyStringSchema,
  runId: RunIdSchema,
  startedAt: TimestampSchema,
  endedAt: TimestampSchema.optional(),
  durationMs: z.number().int().nonnegative().optional(),
  success: z.boolean().optional(),
  inputSummary: z.string(),
  outputPreview: z.string().optional(),
  attachments: z.array(ToolCallAttachmentSchema).default([]),
})
export type ToolCallEntry = z.infer<typeof ToolCallEntrySchema>

export const AgentStatusResponseSchema = z.object({
  agentId: AgentIdSchema,
  status: AgentStatusSchema,
  since: TimestampSchema,
  currentRunId: RunIdSchema.optional(),
  currentToolName: z.string().optional(),
  currentToolStartedAt: TimestampSchema.optional(),
  activeSubAgents: z.array(
    z.object({
      agentId: AgentIdSchema,
      status: AgentStatusSchema,
      taskId: TaskIdSchema,
    }),
  ),
  lastActivityAt: TimestampSchema,
})
export type AgentStatusResponse = z.infer<typeof AgentStatusResponseSchema>

export const AgentActivityResponseSchema = z.object({
  agentId: AgentIdSchema,
  status: AgentStatusSchema,
  currentRun: z
    .object({
      runId: RunIdSchema,
      status: RunStatusSchema,
      startedAt: TimestampSchema,
      toolCalls: z.array(ToolCallEntrySchema),
    })
    .optional(),
  recentToolCalls: z.array(ToolCallEntrySchema),
  subAgents: z.array(
    z.object({
      agentId: AgentIdSchema,
      name: NonEmptyStringSchema,
      status: AgentStatusSchema,
      taskId: TaskIdSchema,
      purpose: z.string().optional(),
    }),
  ),
})
export type AgentActivityResponse = z.infer<typeof AgentActivityResponseSchema>

export const AgentRunFailureRecordSchema = z.object({
  runId: RunIdSchema,
  failedAt: TimestampSchema,
  message: z.string(),
})
export type AgentRunFailureRecord = z.infer<typeof AgentRunFailureRecordSchema>

export const AgentRunFailuresResponseSchema = z.object({
  failures: z.array(AgentRunFailureRecordSchema),
})
export type AgentRunFailuresResponse = z.infer<typeof AgentRunFailuresResponseSchema>

export const AgentMessageSchema = z.object({
  messageId: NonEmptyStringSchema,
  role: MessageRoleSchema,
  contentPreview: z.string(),
  notice: AgentMessageNoticeSchema.optional(),
  fullContent: z.string(),
  threadId: ThreadIdSchema,
  timestamp: TimestampSchema,
})
export type AgentMessage = z.infer<typeof AgentMessageSchema>

/** One authorized history page. Pagination metadata stays in the API envelope. */
export const AgentMessagePageSchema = z.object({
  items: z.array(AgentMessageSchema),
})
export type AgentMessagePage = z.infer<typeof AgentMessagePageSchema>

export const AgentChildSchema = z.object({
  agentId: AgentIdSchema,
  name: NonEmptyStringSchema,
  status: AgentStatusSchema,
  taskId: TaskIdSchema.optional(),
  purpose: z.string().optional(),
  parentAgentId: AgentIdSchema,
  createdAt: TimestampSchema,
})
export type AgentChild = z.infer<typeof AgentChildSchema>

export const RestoreAgentCoreDocumentBodySchema = z.object({
  role: z.enum(['identity', 'working_rules']), pageId: z.string().uuid(),
  expectedPublishedVersionId: z.string().uuid(),
}).strict()

export const ReconcileAgentCoreDocumentBodySchema = RestoreAgentCoreDocumentBodySchema.extend({
  expectedLatestVersionId: z.string().uuid(),
  expectedDraftRevision: z.number().int().nonnegative().optional(),
  action: z.enum(['publish_draft', 'keep_published']),
}).strict()
export type ReconcileAgentCoreDocumentBody = z.infer<typeof ReconcileAgentCoreDocumentBodySchema>

const PendingCoreFileSchema = RestoreAgentCoreDocumentBodySchema.extend({
  publishedVersionNumber: z.number().int().positive(),
  draft: z.object({
    versionId: z.string().uuid(), versionNumber: z.number().int().positive(),
    draftRevision: z.number().int().nonnegative().optional(),
    authorType: z.enum(['user', 'agent']), createdAt: TimestampSchema,
  }).nullable(),
})
export type PendingCoreFile = z.infer<typeof PendingCoreFileSchema>

export const AgentDocumentsResponseSchema = z.object({
  space: z.discriminatedUnion('canRead', [
    z.object({ canRead: z.literal(false) }),
    z.object({
      canRead: z.literal(true),
      id: z.string().uuid(),
      name: NonEmptyStringSchema,
    }),
  ]).nullable(),
  core: z.discriminatedUnion('state', [
    z.object({ state: z.enum(['active', 'long']) }),
    z.object({ state: z.literal('draft_pending'), long: z.boolean(), canEdit: z.boolean(),
      files: z.array(PendingCoreFileSchema).min(1) }),
    z.object({ state: z.literal('restore_required'), canRestore: z.boolean(), files: z.array(z.object({
      role: z.enum(['identity', 'working_rules']), pageId: z.string().uuid(),
      versionId: z.string().uuid(), filename: z.enum(['AGENTS.md', 'personality.md']),
    })).min(1) }),
  ]).optional(),
  // The exact published core versions that the Designer and chat edit. They
  // are returned only after the normal agent-home/document read decision.
  coreDocuments: z.array(z.object({
    filename: z.enum(['AGENTS.md', 'personality.md']),
    pageId: z.string().uuid(),
    role: z.enum(['identity', 'working_rules']),
    versionId: z.string().uuid(),
    versionNumber: z.number().int().positive(),
    markdown: z.string(),
  })).optional(),
  // App-provided agents are immutable blueprints rather than editable org
  // notebooks. They still present the same two-file contract to people and to
  // the runtime, as read-only code-owned projections.
  projectedCoreDocuments: z.array(z.object({
    filename: z.enum(['AGENTS.md', 'personality.md']),
    markdown: z.string(),
    role: z.enum(['identity', 'working_rules']),
  })).optional(),
})
export type AgentDocumentsResponse = z.infer<typeof AgentDocumentsResponseSchema>
