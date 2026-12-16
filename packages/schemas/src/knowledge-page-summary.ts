import { z } from 'zod'
import { KnowledgeIndexingStateSchema, KnowledgePageTransferStateSchema } from './knowledge-finder.js'
import {
  KnowledgePageKindSchema, KnowledgePageStatusSchema,
  KnowledgeSensitivityTierSchema, KnowledgeVisibilitySchema,
} from '@nessie/executor-protocol/knowledge'

const Uuid = z.string().uuid()

/** Listing receipts describe a version; they never contain text or storage locations. */
export const KnowledgeListingVersionSchema = z.object({
  id: Uuid,
  pageId: Uuid,
  versionNumber: z.number().int().positive(),
  draftRevision: z.number().int().nonnegative().optional(),
  body: z.null(),
  bodyRef: z.null(),
  attachmentId: Uuid.nullable(),
  sourceContentHash: z.string().nullable(),
  authorType: z.enum(['user', 'agent', 'service']),
  authorId: z.string(),
  changeComment: z.null(),
  createdAt: z.string(),
})

/** The Finder tree contract, separate from full editor/history responses. */
export const KnowledgePageSummarySchema = z.object({
  id: Uuid,
  spaceId: Uuid,
  title: z.string(),
  summary: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()).nullable(),
  kind: KnowledgePageKindSchema,
  documentRole: z.string().optional(),
  parentPageId: Uuid.nullable(),
  position: z.number().int().nonnegative(),
  status: KnowledgePageStatusSchema,
  labels: z.array(z.string()),
  latestVersion: KnowledgeListingVersionSchema.nullable(),
  publishedVersion: KnowledgeListingVersionSchema.nullable(),
  publishedVersionId: Uuid.nullable(),
  publishedReadOnly: z.boolean().optional(),
  childPageIds: z.array(Uuid),
  revision: z.number().int().nonnegative(),
  organizationId: Uuid,
  projectId: Uuid,
  teamId: Uuid.nullable().optional(),
  channelId: Uuid.nullable().optional(),
  threadId: Uuid.nullable().optional(),
  userId: Uuid.nullable().optional(),
  visibility: KnowledgeVisibilitySchema,
  sensitivityTier: KnowledgeSensitivityTierSchema,
  privateToAgentId: Uuid.nullable().optional(),
  taskId: Uuid.nullable(),
  createdBy: z.string(),
  deletedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  mime: z.string().nullable().optional(),
  sizeBytes: z.string().nullable().optional(),
  shareCount: z.number().int().nonnegative().optional(),
  // Older saved Finder rows predate this field. Live reads always include it.
  sharedByLink: z.boolean().optional(),
  indexing: KnowledgeIndexingStateSchema.optional(),
  transfer: KnowledgePageTransferStateSchema.nullable().optional(),
  sourceRef: z.string(),
  visibilityReason: z.string(),
  policyChainTrace: z.array(z.string()),
})
export type KnowledgePageSummary = z.infer<typeof KnowledgePageSummarySchema>
