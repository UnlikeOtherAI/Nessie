import type { KnowledgeInferenceOrigin, KnowledgePageKind } from '@nessie/schemas'
import type { VersionIntent } from './version-collapse.js'
import type { KnowledgeScopeInput, KnowledgePageVersionDisclosureInput, KnowledgeAuthorType,
  KnowledgeDocumentRole, KnowledgeDocumentOrigin, KnowledgeDocumentTrust } from './types.js'

export type CreatePageInput = KnowledgeScopeInput & KnowledgePageVersionDisclosureInput & {
  /** Source restrictions for derived names, independent of editable metadata. */
  metadataDisclosure?: KnowledgePageVersionDisclosureInput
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
