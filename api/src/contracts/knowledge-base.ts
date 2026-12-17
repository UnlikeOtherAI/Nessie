import { z } from 'zod'

export const PublishKnowledgePageBodySchema = z.object({ expectedVersionId: z.string().uuid(),
  expectedDraftRevision: z.number().int().nonnegative().optional() }).strict()
import {
  KnowledgeIndexingStateSchema,
  KnowledgePageKindSchema,
  KnowledgePageTransferStateSchema,
  KnowledgeSpaceResponseSchema,
} from '@nessie/schemas'

// The Finder's own wire shapes — listings, Get Info, shares, the root and
// transfers — live in @nessie/schemas (`knowledge-finder.ts`) so the admin and
// the API compile against one definition instead of two that can drift, which
// is exactly how `kind` went missing from this file. Re-exported here so a
// knowledge route keeps one import surface.
//
// `KnowledgeVisibilitySchema`, `KnowledgeSensitivityTierSchema` and
// `KnowledgePageStatusSchema` are deliberately *not* re-exported: this file
// declares its own, and two bindings of one name cannot both be exported.
export {
  CreateKnowledgePageShareBodySchema,
  KnowledgeAccessSummarySchema,
  KnowledgeHomeSchema,
  KnowledgeIndexingStateSchema,
  KnowledgeItemInfoSchema,
  KnowledgeLatestQuerySchema,
  KnowledgeLatestResponseSchema,
  KnowledgePageKindSchema,
  KnowledgePageShareAccessSchema,
  KnowledgePageShareRecordSchema,
  KnowledgePageTransferStateSchema,
  KnowledgeRootSchema,
  KnowledgeRootSpaceSchema,
  KnowledgeSharedRowSchema,
  KnowledgeSharedWithMeQuerySchema,
  KnowledgeSharedWithMeResponseSchema,
  KnowledgeVirtualRowSchema,
  TRANSFER_REFUSAL_CODES,
  TRANSFER_SYNCHRONOUS_MAX_PAGES,
  TransferPagesBodySchema,
  TransferResultSchema,
  TransferStatusSchema,
  UpdateKnowledgePageShareBodySchema,
} from '@nessie/schemas'
export type {
  CreateKnowledgePageShareBody,
  KnowledgeAccessSummary,
  KnowledgeHome,
  KnowledgeIndexingState,
  KnowledgeItemInfo,
  KnowledgeLatestQuery,
  KnowledgePageShareAccess,
  KnowledgePageShareRecord,
  KnowledgePageTransferState,
  KnowledgeRoot,
  KnowledgeRootSpace,
  KnowledgeSharedRow,
  KnowledgeSharedWithMeQuery,
  KnowledgeVirtualRow,
  TransferPagesBody,
  TransferRefusalCode,
  TransferResult,
  TransferStatus,
  UpdateKnowledgePageShareBody,
} from '@nessie/schemas'

const NonEmptyStringSchema = z.string().trim().min(1)
const UuidSchema = z.string().uuid()
export const KnowledgePageCreationKeySchema = UuidSchema
const JsonRecordSchema = z.record(z.string(), z.unknown())

export const KnowledgeVisibilitySchema = z.enum([
  'private',
  'channel',
  'team',
  'project',
  'organization',
])
export const KnowledgeSensitivityTierSchema = z.enum([
  'normal',
  'sensitive',
  'restricted',
])
export const KnowledgePageStatusSchema = z.enum(['draft', 'published', 'archived'])
export const KnowledgeAuthorTypeSchema = z.enum(['user', 'agent'])
export const KnowledgeDocumentRoleSchema = z.enum([
  'identity', 'working_rules', 'knowledge', 'template', 'example', 'procedure', 'experience',
])
export const KnowledgeDocumentTrustSchema = z.enum([
  'observed', 'explicitly_confirmed', 'inferred', 'unverified_import',
])
export const KnowledgeDocumentOriginSchema = z.enum([
  'user_authored', 'agent_authored', 'legacy_migration', 'import',
])

const OptionalScopeSchema = z.object({
  projectId: UuidSchema.optional(),
  teamId: UuidSchema.nullable().optional(),
  channelId: UuidSchema.nullable().optional(),
  threadId: UuidSchema.nullable().optional(),
  userId: UuidSchema.nullable().optional(),
  visibility: KnowledgeVisibilitySchema.optional(),
  sensitivityTier: KnowledgeSensitivityTierSchema.optional(),
  privateToAgentId: UuidSchema.nullable().optional(),
})

export const KnowledgePageVersionRecordSchema = z.object({
  id: UuidSchema,
  pageId: UuidSchema,
  versionNumber: z.number().int().positive(),
  body: z.string().nullable(),
  bodyRef: z.string().nullable(),
  // SHA-256 of canonical Markdown attachment bytes. The admin uses this
  // persisted proof to keep Markdown editing available after a display rename.
  sourceContentHash: z.string().nullable(),
  trust: KnowledgeDocumentTrustSchema,
  origin: KnowledgeDocumentOriginSchema,
  authorType: KnowledgeAuthorTypeSchema,
  authorId: NonEmptyStringSchema,
  changeComment: z.string().nullable(),
  createdAt: NonEmptyStringSchema,
})

export const KnowledgeResponseEnvelopeSchema = z.object({
  policyChainTrace: z.array(z.string()),
  sourceRef: NonEmptyStringSchema,
  visibilityReason: NonEmptyStringSchema,
})

// Shared with the admin facade so ownerAgentId and every future response field
// cross the API boundary under one compile-time contract.
export const KnowledgeSpaceRecordSchema = KnowledgeSpaceResponseSchema

export const KnowledgePageRecordSchema = OptionalScopeSchema.extend({
  id: UuidSchema,
  spaceId: UuidSchema,
  title: NonEmptyStringSchema,
  summary: z.string().nullable(),
  metadata: JsonRecordSchema.nullable(),
  documentRole: KnowledgeDocumentRoleSchema,
  // `kind` and `revision` were missing from this contract while the provider
  // record and the admin type both carried them and the route spread the
  // record onto the wire unparsed — the drift that motivated putting the rest
  // of the Finder's shapes in one shared file.
  kind: KnowledgePageKindSchema,
  revision: z.number().int().nonnegative(),
  parentPageId: UuidSchema.nullable(),
  position: z.number().int().nonnegative(),
  status: KnowledgePageStatusSchema,
  // The Finder's row fields. `.optional()` in Wave 0 and required here in Wave
  // 1A, now that the listing enrichment (`native-list-enrichment.ts`, called
  // from the provider's `listPages`) computes all four — the one deliberate
  // two-step in this contract.
  //
  // A file's mime/bytes come from its current version's attachment, a
  // document's bytes from octet_length(body); a folder has neither.
  // `sizeBytes` is a decimal string because it is a BigInt
  // (docs/standards/file-storage.md).
  mime: z.string().nullable(),
  sizeBytes: z.string().nullable(),
  // KnowledgePageShare rows on this page; 0 outside personal spaces.
  shareCount: z.number().int().nonnegative(),
  indexing: KnowledgeIndexingStateSchema,
  // Set while a cross-space move or copy of this page is in flight.
  transfer: KnowledgePageTransferStateSchema.nullable().optional(),
  // Set when this page is a ticket-bound document (or a ticket's document folder).
  taskId: UuidSchema.nullable(),
  labels: z.array(NonEmptyStringSchema),
  latestVersion: KnowledgePageVersionRecordSchema.nullable(),
  publishedVersion: KnowledgePageVersionRecordSchema.nullable(),
  publishedVersionId: UuidSchema.nullable(),
  organizationId: UuidSchema,
  projectId: UuidSchema,
  visibility: KnowledgeVisibilitySchema,
  sensitivityTier: KnowledgeSensitivityTierSchema,
  createdBy: NonEmptyStringSchema,
  deletedAt: z.string().nullable(),
  createdAt: NonEmptyStringSchema,
  updatedAt: NonEmptyStringSchema,
}).merge(KnowledgeResponseEnvelopeSchema)

export const KnowledgeSearchPassageSchema = z.object({
  content: NonEmptyStringSchema,
  endOffset: z.number().int().nonnegative(),
  score: z.number(),
  startOffset: z.number().int().nonnegative(),
})

export const KnowledgeSearchHitSchema = z.object({
  page: KnowledgePageRecordSchema,
  snippet: NonEmptyStringSchema,
  passages: z.array(KnowledgeSearchPassageSchema).optional(),
  score: z.number().optional(),
})

export const CreateKnowledgeSpaceBodySchema = OptionalScopeSchema.extend({
  name: NonEmptyStringSchema.max(200),
  description: z.string().max(2000).nullable().optional(),
  metadata: JsonRecordSchema.nullable().optional(),
  writeRestricted: z.boolean().optional(),
  memberUserIds: z.array(UuidSchema).max(500).optional(),
  memberAgentIds: z.array(UuidSchema).max(64).optional(),
})

export const UpdateKnowledgeSpaceBodySchema = z.object({
  name: NonEmptyStringSchema.max(200).optional(),
  description: z.string().max(2000).nullable().optional(),
  metadata: JsonRecordSchema.nullable().optional(),
  visibility: KnowledgeVisibilitySchema.optional(),
  sensitivityTier: KnowledgeSensitivityTierSchema.optional(),
  writeRestricted: z.boolean().optional(),
  memberUserIds: z.array(UuidSchema).max(500).optional(),
  memberAgentIds: z.array(UuidSchema).max(64).optional(),
})

export const CreateKnowledgePageBodySchema = OptionalScopeSchema.extend({
  title: NonEmptyStringSchema.max(240),
  // Only these two: a file node is created by uploading bytes
  // (`POST /spaces/:spaceId/files`), never by asking for the kind, so `file`
  // here would be a page with no version and no attachment. A folder carries
  // no body, bodyRef, changeComment or labels-on-a-version — the provider
  // refuses content on one rather than dropping it.
  kind: z.enum(['document', 'folder', 'package']).optional(),
  summary: z.string().max(2000).nullable().optional(),
  metadata: JsonRecordSchema.nullable().optional(),
  parentPageId: UuidSchema.nullable().optional(),
  position: z.number().int().nonnegative().optional(),
  labels: z.array(NonEmptyStringSchema.max(80)).max(32).optional(),
  body: z.string().nullable().optional(),
  bodyRef: z.string().nullable().optional(),
  changeComment: z.string().max(1000).nullable().optional(),
})

export const UpdateKnowledgePageBodySchema = z.object({
  title: NonEmptyStringSchema.max(240).optional(),
  summary: z.string().max(2000).nullable().optional(),
  metadata: JsonRecordSchema.nullable().optional(),
  labels: z.array(NonEmptyStringSchema.max(80)).max(32).optional(),
  body: z.string().nullable().optional(),
  bodyRef: z.string().nullable().optional(),
  visibility: KnowledgeVisibilitySchema.optional(),
  sensitivityTier: KnowledgeSensitivityTierSchema.optional(),
  changeComment: z.string().max(1000).nullable().optional(),
  /**
   * Sent by an autosaving editor. `false`: an autosave, which collapses into
   * the same person's open version inside ten quiet minutes. `true`: Publish,
   * "Name this version…" or leaving the editor, which also seals that
   * version. Absent: every save is its own version, as for agents and renames
   * (packages/knowledge/src/version-collapse.ts).
   */
  version: z.boolean().optional(),
})

export const MoveKnowledgePageBodySchema = z.object({
  parentPageId: UuidSchema.nullable().optional(),
  position: z.number().int().nonnegative().optional(),
})

export const RestoreKnowledgePageVersionBodySchema = z.object({
  changeComment: z.string().max(1000).nullable().optional(),
})

export const SearchKnowledgePagesBodySchema = z.object({
  query: z.string().max(500).optional(),
  labels: z.array(NonEmptyStringSchema.max(80)).max(32).optional(),
  projectId: UuidSchema.optional(),
  spaceId: UuidSchema.optional(),
  cursor: z.string().optional(),
  limit: z.number().int().positive().max(200).optional(),
  mode: z.enum(['keyword', 'hybrid']).optional(),
})

// Ticket-bound documents + personal-space provisioning (api/src/routes/knowledge-tasks.ts).
export const MyDocsSpaceResponseSchema = z.object({
  spaceId: UuidSchema,
})

export const CreateTaskDocumentBodySchema = z.object({
  title: NonEmptyStringSchema.max(240),
  body: z.string().nullable().optional(),
  kind: z.enum(['document', 'spreadsheet']).optional(),
}).refine((input) => input.kind !== 'spreadsheet' || input.body == null, {
  message: 'Spreadsheet documents do not accept note bodies',
})

// GET /api/v1/knowledge/recent-pages — "what was written down lately in this
// project". projectId is required: this list is always about one project, never
// a silently-narrowed org-wide read.
// `limit` is clamped by the provider (default 5, ceiling 20) rather than
// rejected here: an over-large ask is a capped list, not a client error.
export const KnowledgeRecentPagesQuerySchema = z.object({
  projectId: UuidSchema,
  limit: z.coerce.number().int().positive().optional(),
})

export const KnowledgeRecentPageRecordSchema = z.object({
  id: UuidSchema,
  spaceId: UuidSchema,
  spaceName: NonEmptyStringSchema,
  title: NonEmptyStringSchema,
  // The full kind enum: folders are excluded from this list by the provider's
  // query, not by a narrower wire type that would misdescribe the column.
  kind: KnowledgePageKindSchema,
  status: KnowledgePageStatusSchema,
  updatedAt: NonEmptyStringSchema,
})

export const KnowledgeListQuerySchema = z.object({
  cursor: z.string().optional(),
  direction: z.enum(['forward', 'backward']).optional(),
  includePersonal: z.enum(['true', 'false']).optional(),
  includeArchived: z.enum(['true', 'false']).optional(),
  limit: z.coerce.number().int().positive().max(200).optional(),
  projectId: UuidSchema.optional(),
})

// Opt-in `search.summary`: bounded, cited answer synthesized from the top
// hybrid-search chunks. `taskId`, when set, restricts results to chunks
// whose page is bound to that ticket (mirrors HybridSearchPagesInput.taskId).
export const SearchSummaryBodySchema = z.object({
  query: NonEmptyStringSchema.max(500),
  projectId: UuidSchema.optional(),
  spaceId: UuidSchema.optional(),
  taskId: UuidSchema.optional(),
  limit: z.number().int().positive().max(50).optional(),
})

export const SearchSummaryResponseSchema = z.object({
  answer: z.string().nullable(),
  citations: z.array(z.object({
    pageId: UuidSchema,
    title: NonEmptyStringSchema,
    spaceId: UuidSchema,
    quote: z.string().max(200),
  })),
  sources: z.array(z.object({
    pageId: UuidSchema,
    title: NonEmptyStringSchema,
    spaceId: UuidSchema,
    snippet: NonEmptyStringSchema,
  })),
  reason: z.literal('no_matches').optional(),
  policyChainTrace: z.array(z.string()),
})

export type CreateKnowledgePageBody = z.infer<typeof CreateKnowledgePageBodySchema>
export type CreateKnowledgeSpaceBody = z.infer<typeof CreateKnowledgeSpaceBodySchema>
export type CreateTaskDocumentBody = z.infer<typeof CreateTaskDocumentBodySchema>
export type MyDocsSpaceResponse = z.infer<typeof MyDocsSpaceResponseSchema>
export type MoveKnowledgePageBody = z.infer<typeof MoveKnowledgePageBodySchema>
export type RestoreKnowledgePageVersionBody =
  z.infer<typeof RestoreKnowledgePageVersionBodySchema>
export type SearchKnowledgePagesBody = z.infer<typeof SearchKnowledgePagesBodySchema>
export type SearchSummaryBody = z.infer<typeof SearchSummaryBodySchema>
export type SearchSummaryResponse = z.infer<typeof SearchSummaryResponseSchema>
export type UpdateKnowledgePageBody = z.infer<typeof UpdateKnowledgePageBodySchema>
export type UpdateKnowledgeSpaceBody = z.infer<typeof UpdateKnowledgeSpaceBodySchema>
