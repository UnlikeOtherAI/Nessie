import type {
  KnowledgeIndexingState,
  KnowledgePageKind,
  KnowledgeInferenceOrigin,
  KnowledgePageTransferState,
} from '@nessie/schemas'

import type { SpaceViewer } from './access.js'
import type {
  AgentCoreMigrationInput,
  AgentCoreMigrationResult,
  AgentCoreDocumentUpdateInput,
  AgentCoreDocumentUpdateResult,
} from './agent-core-types.js'
import type { VersionIntent } from './version-collapse.js'
import type { KnowledgeChangeActor } from './change-journal.js'

export type {
  AgentCoreMigrationDraft,
  AgentCoreMigrationInput,
  AgentCoreMigrationResult,
  AgentCoreDocumentUpdateDraft,
  AgentCoreDocumentUpdateInput,
  AgentCoreDocumentUpdateResult,
} from './agent-core-types.js'


export type KnowledgeProviderKind =
  | 'first_party'
  | 'github'
  | 'confluence'
  | 'notion'
  | 'wiki'
  | 'url'
  | 'mcp'

export type KnowledgeVisibility =
  | 'private'
  | 'channel'
  | 'team'
  | 'project'
  | 'organization'

export type KnowledgeSensitivityTier = 'normal' | 'sensitive' | 'restricted'
export type KnowledgePageStatus = 'draft' | 'published' | 'archived'
// A page is an editable rich-text document, a stored file node (each version
// backed by an Attachment), a spreadsheet — a live IronCalc workbook whose
// journal is `spreadsheet_op_batches` and whose durable versions are xlsx
// renditions — or a folder. A folder is a page of kind `folder`: no versions,
// never published, never indexed; its children are the pages whose
// `parentPageId` is it. Every branch over this union is exhaustive on purpose —
// a kind added later must say what it does rather than read as a document.
export type { KnowledgePageKind } from '@nessie/schemas'
export type KnowledgeAuthorType = 'user' | 'agent'
export type KnowledgeDocumentRole =
  | 'identity'
  | 'working_rules'
  | 'knowledge'
  | 'template'
  | 'example'
  | 'procedure'
  | 'experience'
export type KnowledgeDocumentTrust =
  | 'observed'
  | 'explicitly_confirmed'
  | 'inferred'
  | 'unverified_import'
export type KnowledgeDocumentOrigin =
  | 'user_authored'
  | 'agent_authored'
  | 'legacy_migration'
  | 'import'

/** One source scope a version must retain in addition to its document home. */
export type KnowledgePageVersionBasisScope = {
  scopeId: string
  scopeType: string
}

/** A private-conversation author whose material informed this exact version. */
export type KnowledgePageVersionDisclosureSource = {
  sourceAuthorUserId: string | null
  sourceChannelId: string
}

export type KnowledgePageVersionDisclosureInput = {
  basisScopes?: KnowledgePageVersionBasisScope[]
  disclosureSources?: KnowledgePageVersionDisclosureSource[]
}

export type KnowledgeProviderCapabilities = {
  canWrite: boolean
  canIncrementalSync: boolean
  supportsNativeSearch: boolean
  supportsServerSideACL: boolean
  supportsVersionHistory: boolean
  supportsHierarchicalPages: boolean
  supportsDeterministicSearch: boolean
}

export type KnowledgeScopeInput = {
  organizationId: string
  projectId: string
  teamId?: string | null
  channelId?: string | null
  threadId?: string | null
  userId?: string | null
  visibility?: KnowledgeVisibility
  sensitivityTier?: KnowledgeSensitivityTier
  privateToAgentId?: string | null
}

export type KnowledgePageVersionRecord = {
  /** Server-verified derived-body projection; never a writer argument or raw-history permission. */
  projectBodyDisclosureId?: string
  id: string
  pageId: string
  versionNumber: number
  body: string | null
  bodyRef: string | null
  // For file nodes: the stored object backing this version.
  attachmentId: string | null
  // SHA-256 of the canonical Markdown attachment bytes. Null for rich-text
  // pages and legacy file versions whose projection has not been backfilled.
  sourceContentHash: string | null
  // A listing may omit the body while retaining its exact integrity receipt.
  // Only populated for legacy rich-text versions without sourceContentHash.
  bodyIntegrityHash?: string
  trust: KnowledgeDocumentTrust
  origin: KnowledgeDocumentOrigin
  authorType: KnowledgeAuthorType
  authorId: string
  changeComment: string | null
  createdAt: string
} & Required<KnowledgePageVersionDisclosureInput>

export type KnowledgeSpaceRecord = KnowledgeScopeInput & {
  id: string
  name: string
  description: string | null
  metadata: Record<string, unknown> | null
  // Output-only ownership fact. It is deliberately absent from
  // KnowledgeScopeInput/CreateSpaceInput: only the dedicated provisioner may
  // mint an agent-owned space (docs/plans/2026-08-31-agent-documents.md §2.1).
  ownerAgentId: string | null
  writeRestricted: boolean
  memberUserIds: string[]
  memberAgentIds: string[]
  createdBy: string
  deletedAt: string | null
  createdAt: string
  updatedAt: string
}

export type KnowledgePageRecord = KnowledgeScopeInput & {
  /** Readable published content only; newer metadata/history and mutations are not admitted. */
  publishedReadOnly?: boolean
  id: string
  spaceId: string
  title: string
  summary: string | null
  metadata: Record<string, unknown> | null
  documentRole: KnowledgeDocumentRole
  kind: KnowledgePageKind
  parentPageId: string | null
  position: number
  status: KnowledgePageStatus
  labels: string[]
  // Ticket binding: set when this page is a ticket-bound document (or the
  // ticket's document folder). Loose envelope column — see the schema comment
  // on KnowledgePage.taskId.
  taskId: string | null
  latestVersion: KnowledgePageVersionRecord | null
  publishedVersion: KnowledgePageVersionRecord | null
  publishedVersionId: string | null
  // Optimistic concurrency for the page row itself, incremented on every
  // update. `versionNumber` belongs to a per-version row and cannot serve an
  // `If-Match`; this is what the auto-saving editor states and the API checks.
  revision: number
  createdBy: string
  deletedAt: string | null
  createdAt: string
  updatedAt: string
  // The Finder's row fields. Optional in Wave 0 and filled by the listing
  // enrichment in Wave 1A, which is when the `?` comes off: a contract that
  // demanded them before anything computed them would have made every existing
  // construction site a compile error for a field nobody could yet supply.
  //
  // `mime`/`sizeBytes`: a file's current version's attachment, a document's
  // octet_length(body), null for a folder. `sizeBytes` is a decimal string
  // because it is a BigInt (docs/standards/file-storage.md).
  mime?: string | null
  sizeBytes?: string | null
  // KnowledgePageShare rows on this page; 0 outside personal spaces.
  shareCount?: number
  /** An active public link exists, even when a policy temporarily keeps it closed. */
  sharedByLink?: boolean
  indexing?: KnowledgeIndexingState
  // Set while a cross-space move or copy of this page is in flight. The row
  // reads "Moving…"/"Copying…" and refuses edits, moves and deletes.
  transfer?: KnowledgePageTransferState | null
}

export type KnowledgeSearchPassage = {
  content: string
  endOffset: number
  score: number
  startOffset: number
}

export type KnowledgeSearchHit = {
  page: KnowledgePageRecord
  snippet: string
  passages?: KnowledgeSearchPassage[]
  score?: number
}

export type KnowledgePageTreeNode = KnowledgePageRecord & {
  childPageIds: string[]
}

// A project's "recently updated documents" row: exactly the fields a recency
// list renders. Deliberately narrower than KnowledgePageRecord — no bodies, no
// version envelopes, no summary — because this feeds a capped, at-a-glance
// list, not a document view.
export type KnowledgeRecentPageRecord = {
  id: string
  spaceId: string
  spaceName: string
  title: string
  kind: KnowledgePageKind
  status: KnowledgePageStatus
  updatedAt: string
}

export type KnowledgePageCursorPage<T> = {
  data: T[]
  meta: {
    cursor: string | null
    hasMore: boolean
    // Present for list APIs that support a reverse keyset fetch. Older search
    // implementations remain forward-only and omit it.
    previousCursor?: string | null
    total?: number
  }
}

export type ListSpacesInput = {
  /** Internal Finder split: agent homes have their own directory. */
  agentOwnedOnly?: boolean
  cursor?: string
  direction?: 'forward' | 'backward'
  /** Internal Finder split: ordinary shared folders must not be crowded out by agent homes. */
  excludeAgentOwned?: boolean
  // Personal spaces have their own stable doorway (My Docs) and are omitted
  // from general/project navigation unless a picker explicitly asks for them.
  includePersonal?: boolean
  limit?: number
  organizationId: string
  projectId?: string
  teamId?: string
  // When set (and not a bypass viewer), results are filtered to spaces the
  // viewer is allowed to read.
  viewer?: SpaceViewer
}

export type ListPagesInput = {
  disclosureViewer?: import('@nessie/runtime').DisclosureViewer
  organizationId: string
  spaceId: string
  includeArchived?: boolean
}

export type ListRecentPagesInput = {
  disclosureViewer?: import('@nessie/runtime').DisclosureViewer
  organizationId: string
  // Required: this list is always "this project's recent documents".
  projectId: string
  // Defaults to 5, clamped to 20.
  limit?: number
  // When set (and not a bypass viewer), results are pre-filtered in SQL to
  // spaces the viewer is allowed to read (mirrors canReadSpace).
  viewer?: SpaceViewer
}

export type SearchPagesInput = {
  publishedOnly?: boolean
  disclosureViewer?: import('@nessie/runtime').DisclosureViewer
  cursor?: string
  labels?: string[]
  limit?: number
  organizationId: string
  projectId?: string
  query?: string
  spaceId?: string
  // When set, results are restricted to pages bound to this ticket.
  taskId?: string
  // When set (and not a bypass viewer), results are pre-filtered in SQL to
  // spaces the viewer is allowed to read (mirrors canReadSpace).
  viewer?: SpaceViewer
}

export type HybridSearchPagesInput = {
  publishedOnly?: boolean
  disclosureViewer?: import('@nessie/runtime').DisclosureViewer
  organizationId: string
  query: string
  queryEmbedding: number[] | null
  embeddingModel?: string | null
  viewer?: SpaceViewer
  projectId?: string
  spaceId?: string
  // When set, results come only from these spaces; an empty list matches
  // nothing. A fence a run holds whatever the viewer may read (a website
  // chat's answer folders), applied in the candidate queries so the limit is
  // spent inside it.
  spaceIds?: readonly string[]
  // When set, results are restricted to chunks whose page is bound to this
  // ticket.
  taskId?: string
  limit?: number
}

export type CreateSpaceInput = KnowledgeScopeInput & {
  // ownerAgentId is deliberately absent: ordinary callers and agent tools may
  // not claim a space for an agent. The dedicated provisioner writes that
  // ownership fact directly (docs/plans/2026-08-31-agent-documents.md §2.1).
  createdBy: string
  description?: string | null
  memberUserIds?: string[]
  memberAgentIds?: string[]
  metadata?: Record<string, unknown> | null
  name: string
  writeRestricted?: boolean
}

export type UpdateSpaceInput = Partial<{
  description: string | null
  memberUserIds: string[]
  memberAgentIds: string[]
  metadata: Record<string, unknown> | null
  name: string
  sensitivityTier: KnowledgeSensitivityTier
  visibility: KnowledgeVisibility
  writeRestricted: boolean
}>

export type CreatePageInput = KnowledgeScopeInput & KnowledgePageVersionDisclosureInput & {
  /** Internal explicit indexing choice. Null retains deterministic projection but enqueues no AI indexing. */
  inferenceOrigin?: KnowledgeInferenceOrigin | null
  /** Internal durable-effect identity. Routes never accept a caller-selected page id. */
  id?: string
  authorId: string
  authorType: KnowledgeAuthorType
  body?: string | null
  bodyRef?: string | null
  documentRole?: KnowledgeDocumentRole
  // For file nodes: kind = 'file' and the v1 version is backed by this attachment.
  kind?: KnowledgePageKind
  attachmentId?: string | null
  changeComment?: string | null
  origin?: KnowledgeDocumentOrigin
  trust?: KnowledgeDocumentTrust
  createdBy: string
  labels?: string[]
  metadata?: Record<string, unknown> | null
  parentPageId?: string | null
  position?: number
  spaceId: string
  summary?: string | null
  title: string
  // Binds the created page to a ticket (Task.id). Loose envelope column, no FK.
  taskId?: string | null
  /** The computer whose folder sync made this write: the change journal's echo key. */
  actorExecutorId?: string | null
}

// Add a new version to a file node, backed by a freshly stored attachment.
export type AddFileVersionInput = KnowledgePageVersionDisclosureInput & {
  /** A saved upload has an openable HTML preview on the document surface. */
  invalidateHtmlPreview?: boolean
  /** Sequence captured by the internal workbook snapshot writer. */
  spreadsheetSnapshotSeq?: number
  /** Internal captured spreadsheet saving admission; not a tool/wire argument. */
  /** Null means a spreadsheet's saved head had no admitted origin. */
  inferenceOrigin?: KnowledgeInferenceOrigin | null
  organizationId: string
  pageId: string
  attachmentId: string
  authorId: string
  authorType: KnowledgeAuthorType
  changeComment?: string | null
  origin?: KnowledgeDocumentOrigin
  trust?: KnowledgeDocumentTrust
  // A downloaded Markdown editor pins the file version it edited. Ordinary
  // upload remains append-only without this optional compare-and-swap fence.
  expectedLatestVersionId?: string
  /** An autosaving editor's save (`version-collapse.ts`); absent = its own sealed version. */
  versionIntent?: VersionIntent
  /**
   * The searchable projection of the attachment, and its content identity.
   *
   * **Honoured only for a `spreadsheet` page**, and refused for every other
   * kind. FileService bytes are the authority for a file node's body, which is
   * why the provider derives the Markdown projection itself rather than
   * trusting caller text next to an attachment id. A spreadsheet has no such
   * path: its body is a projection of the *engine's* workbook, which nothing
   * downstream of the stored xlsx can reproduce, and its identity is the
   * canonical projection's hash rather than a hash of the bytes — `toBytes()`
   * is not byte-deterministic, so an unchanged workbook would hash differently
   * on every save (decisions.md §"Spike A").
   */
  body?: string | null
  sourceContentHash?: string | null
  /** The computer whose folder sync made this write: the change journal's echo key. */
  actorExecutorId?: string | null
}

/**
 * The page's file version after the save, and bytes no version names any
 * more — the open version's when an autosave replaced it, or the upload's own
 * when it matched what the page already held. The caller deletes those
 * through `FileService` after the save has committed.
 */
export type AddedFileVersion = KnowledgePageVersionRecord & { releasedAttachmentId: string | null }

/**
 * The caller's `If-Match` revision is not the page's current one: somebody
 * saved in between. The choice is the person's, never a last-write-wins
 * (docs/navigation/overview.md → "Drafts").
 */
export class KnowledgePageRevisionConflictError extends Error {
  constructor(readonly currentRevision: number) {
    super('Knowledge page revision conflict')
    this.name = 'KnowledgePageRevisionConflictError'
  }
}

export type UpdatePageInput = KnowledgePageVersionDisclosureInput & Partial<{
  body: string | null
  bodyRef: string | null
  origin?: KnowledgeDocumentOrigin
  changeComment: string | null
  labels: string[]
  metadata: Record<string, unknown> | null
  sensitivityTier: KnowledgeSensitivityTier
  summary: string | null
  title: string
  visibility: KnowledgeVisibility
  trust?: KnowledgeDocumentTrust
}> & {
  authorId: string
  authorType: KnowledgeAuthorType
  organizationId: string
  // The revision the caller edited, from `If-Match`. Undefined = no opinion.
  expectedRevision?: number
  /** Explicit body-only amendment from this page's still-current published pointer; history remains retained. */
  baseVersionId?: string
  // Authorized human edits to an already published document publish the new version atomically.
  // An autosave never publishes; the save that seals it does (`version-collapse.ts`).
  publishOnSave?: boolean
  /** An autosaving editor's save (`version-collapse.ts`); absent = its own sealed version. */
  versionIntent?: VersionIntent
  /** The computer whose folder sync made this write: the change journal's echo key. */
  actorExecutorId?: string | null
}

export type MovePageInput = {
  organizationId: string
  pageId: string
  parentPageId?: string | null
  position?: number
  // A move is a page edit too. When supplied from If-Match it prevents a
  // stale tree drag from overwriting a colleague's later change.
  expectedRevision?: number
  /** Who moved it, for the change journal; unattributed callers journal as `system`. */
  actor?: KnowledgeChangeActor
}

export type PublishPageInput = {
  expectedRevision?: number
  /** Publish only this approved draft; a newer version causes a conflict. */
  expectedVersionId?: string
  // The authenticated human that made publication happen. Optional for
  // service-level callers; when present, they are excluded from their own
  // publication attention item.
  actorUserId?: string | null
  organizationId: string
  pageId: string
}

/* Direct deletion captures its storage attribution. Folder-sync archives retain bytes until their cutoff. */
export type ArchivePageOptions = {
  actor?: KnowledgeChangeActor
  /** Names this archive operation (stamped on every page it archives); a fresh id when absent. */
  operationId?: string
  /** Archive only while the page is at this revision (`KnowledgePageRevisionConflictError`). */
  expectedRevision?: number
  cleanupAttribution?: import('@nessie/runtime').LedgerAttribution
  purgeFiles?: boolean
  purgePageFiles?: (pageId: string) => Promise<void>
}

/** Who changed a space, for the change journal; unattributed callers journal as `system`. */
export type KnowledgeSpaceChangeOptions = { actor?: KnowledgeChangeActor }

export type RestorePageVersionInput = KnowledgePageVersionDisclosureInput & {
  authorId: string
  authorType: KnowledgeAuthorType
  changeComment?: string | null
  origin?: KnowledgeDocumentOrigin
  trust?: KnowledgeDocumentTrust
  organizationId: string
  pageId: string
  versionId: string
  /** The computer whose folder sync made this write: the change journal's echo key. */
  actorExecutorId?: string | null
}

export type KnowledgeProvider = {
  capabilities: KnowledgeProviderCapabilities
  releasedPublishedPage?: <T extends KnowledgePageRecord>(page: T, viewer: import('@nessie/runtime').DisclosureViewer) => Promise<T | null>
  id: string
  kind: KnowledgeProviderKind
  addFileVersion: (input: AddFileVersionInput) => Promise<AddedFileVersion | null>
  archivePage: (
    organizationId: string, pageId: string, options?: ArchivePageOptions,
  ) => Promise<KnowledgePageRecord | null>
  archiveSpace: (
    organizationId: string, spaceId: string, options?: KnowledgeSpaceChangeOptions,
  ) => Promise<KnowledgeSpaceRecord | null>
  createPage: (input: CreatePageInput) => Promise<KnowledgePageRecord>
  migrateAgentCoreDocuments?: (input: AgentCoreMigrationInput) => Promise<AgentCoreMigrationResult>
  updateAgentCoreDocuments?: (input: AgentCoreDocumentUpdateInput) => Promise<AgentCoreDocumentUpdateResult>
  createSpace: (input: CreateSpaceInput) => Promise<KnowledgeSpaceRecord>
  getPage: (organizationId: string, pageId: string) => Promise<KnowledgePageRecord | null>
  getSpace: (organizationId: string, spaceId: string) => Promise<KnowledgeSpaceRecord | null>
  listPages: (input: ListPagesInput) => Promise<KnowledgePageTreeNode[]>
  listPageSummaries: (
    input: import('./native-page-summaries.js').ListPageSummariesInput,
  ) => Promise<KnowledgePageTreeNode[]>
  /** Optional proof-only lookup for pages already admitted by the caller's space/share gate. */
  pageIdsWithUnreadableVersions?: (
    organizationId: string,
    pageIds: readonly string[],
    viewer: import('@nessie/runtime').DisclosureViewer,
  ) => Promise<ReadonlySet<string>>
  listRecentPages: (input: ListRecentPagesInput) => Promise<KnowledgeRecentPageRecord[]>
  listSpaces: (input: ListSpacesInput) => Promise<KnowledgePageCursorPage<KnowledgeSpaceRecord>>
  listVersions: (
    organizationId: string,
    pageId: string,
    versionId?: string,
  ) => Promise<KnowledgePageVersionRecord[]>
  movePage: (input: MovePageInput) => Promise<KnowledgePageRecord | null>
  publishPage: (input: PublishPageInput) => Promise<KnowledgePageRecord | null>
  restoreVersion: (input: RestorePageVersionInput) => Promise<KnowledgePageRecord | null>
  searchPages: (input: SearchPagesInput) => Promise<KnowledgePageCursorPage<KnowledgeSearchHit>>
  searchPagesHybrid?: (
    input: HybridSearchPagesInput,
  ) => Promise<KnowledgePageCursorPage<KnowledgeSearchHit>>
  updatePage: (pageId: string, input: UpdatePageInput) => Promise<KnowledgePageRecord | null>
  updateSpace: (
    organizationId: string,
    spaceId: string,
    input: UpdateSpaceInput,
    options?: KnowledgeSpaceChangeOptions,
  ) => Promise<KnowledgeSpaceRecord | null>
}
