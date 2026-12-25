import type { Prisma } from '@prisma/client'
import type { KnowledgeInferenceOrigin, KnowledgePageKind } from '@nessie/schemas'
import type {
  KnowledgeAuthorType, KnowledgeDocumentOrigin, KnowledgeDocumentRole, KnowledgeDocumentTrust,
  KnowledgePageVersionDisclosureInput, KnowledgePageVersionRecord, KnowledgeScopeInput,
} from './types.js'
import type { VersionIntent } from './version-collapse.js'

export type CreatePageInput = KnowledgeScopeInput & KnowledgePageVersionDisclosureInput & {
  /** Internal explicit indexing choice. Null retains deterministic projection but enqueues no AI indexing. */
  inferenceOrigin?: KnowledgeInferenceOrigin | null
  /** A streamed run result will retain the exact bytes saved here. */
  retainForRun?: boolean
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
  // Pin the authorised space and the bytes edited under the same page lock.
  expectedSpaceId?: string
  expectedLatestVersionId?: string
  expectedDraftRevision?: number
  expectedRevision?: number
  /** A whole-file upload must identify the draft it replaces. */
  requireObservedDraft?: boolean
  /** A streamed run result will retain the exact bytes saved here. */
  retainForRun?: boolean
  /** One step of a design: this save and what it replaces can both be gone back to (`page-steps.ts`). */
  keepStep?: boolean
  /** Admit extraction in the same transaction before the draft is advanced. */
  onVersionWritten?: (tx: Prisma.TransactionClient, version: KnowledgePageVersionRecord) => Promise<void>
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

export type PublishPageInput = {
  expectedRevision?: number
  expectedSpaceId?: string
  expectedVersionId?: string
  expectedDraftRevision?: number
  // The authenticated human that made publication happen. Optional for
  // service-level callers; when present, they are excluded from their own
  // publication attention item.
  actorUserId?: string | null
  organizationId: string
  pageId: string
}
