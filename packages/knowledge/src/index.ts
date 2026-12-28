export { documentTriggerCreationTime } from './draft-history.js'
export { currentVersionOrder } from './version-order.js'
export {
  ensureInitialPlatformSkills, type InitialPlatformSkill,
} from './platform-skill-seed.js'
export { documentSourceKey, documentTextSections, prepareDocumentSections, readDocumentSections } from './document-sections.js'
export { validatePlatformSkillReferences } from './platform-skill-references.js'
export {
  createPlatformSkillCategory, updatePlatformSkillCategory, resolvePlatformSkillCategory,
} from './platform-skill-categories.js'
export {
  platformSkillSnapshot, draftPlatformSkillSnapshot, publishedPlatformSkillSnapshot,
  assertPlatformSkillReleaseReview, getPlatformSkillReview, checkPlatformSkill,
} from './platform-skill-review.js'
export {
  composeAgentSkillPolicy, resolveAgentSkillPolicy, authorizeAgentSkillPolicy, getAgentSkillPolicy,
  saveAgentSkillPolicy, assertAgentSkillAllowed, listAgentPublishedSkills, readAgentPublishedSkill,
  loadAgentAlwaysSkills,
} from './agent-skill-policy.js'
export {
  readPortableAgentSkillPolicy, importPortableAgentSkillPolicy, copyAgentSkillPolicy,
  type PortableAgentSkillPolicy,
} from './agent-skill-portable.js'
export { PlatformSkillError } from './platform-skill-release.js'
export {
  listPlatformSkills, readPublishedPlatformSkill, readPlatformSkillReleasePage, authorizePublishedPlatformSkillVersion,
  authorizePublishedPlatformSkillMetadata,
} from './platform-skill-read.js'
export {
  formatPlatformSkillCatalogue, platformSkillCatalogueEntry, platformSkillCatalogueMetadataHash,
} from './platform-skill-catalogue.js'
export type {
  PlatformSkillCatalogueEntry, PlatformSkillCatalogueDiscovery, PlatformSkillCatalogueMeta,
  PlatformSkillCataloguePage, FormattedPlatformSkillCatalogue,
} from './platform-skill-catalogue.js'
export {
  getPlatformSkill, getPlatformSkillPage, listPlatformSkillCategories,
  listPlatformSkillPages, listPlatformSkillVersions,
} from './platform-skill-library.js'
export {
  createPlatformSkill, updatePlatformSkill, createPlatformSkillPage, updatePlatformSkillPage,
  restorePlatformSkillVersion, publishPlatformSkill, unpublishPlatformSkill,
  reviewPlatformSkillPublication, applyPlatformSkillPublication,
} from './platform-skill-write.js'
export {
  DocumentStructureError, assertBundlePath, assertDocumentFilename, assertFolderHasNoContent, sliceDocumentRevision,
} from './document-primitives.js'
export { documentImageArchive } from './document-image-archive.js'
export { editDocumentPackage } from './package-edits.js'
export { withoutEmptyStart } from './wireframe-start.js'
export { validateWireframePackage } from './wireframe-validation.js'
export {
  CORE_DOCUMENT_ROLES,
  CoreDocumentIntegrityError,
  CoreDocumentArchivedError,
  coreDocumentFilename,
  isAgentCoreDocumentPage,
  loadActiveAgentCoreDocuments,
} from './agent-core-documents.js'
export { AgentCoreConflictError, pendingCoreFiles } from './agent-core-drafts.js'
export { reconcileAgentCoreDocument } from './agent-core-reconcile.js'
export { restoreArchivedAgentCoreDocument } from './agent-core-restore.js'
export { CORE_DOCUMENT_FILENAMES } from './agent-core-contract.js'
export { migrateAgentCoreDocuments, updateAgentCoreDocuments } from './agent-core-migration.js'
export {
  agentCoreTokenBudget,
  ensureCanonicalAgentCore,
  estimateAgentCoreTokens,
  readCanonicalAgentCore,
  writeCanonicalAgentCore,
} from './agent-core-write.js'
export type { CanonicalAgentCore, EnsureCanonicalAgentCoreInput } from './agent-core-write.js'
export type {
  ActiveCoreDocument,
  CoreDocumentRole,
} from './agent-core-documents.js'
export {
  archivablePageIds,
  buildNativeSourceRef,
  buildSpaceSourceRef,
  createNativeKnowledgeProvider,
  supportsKnowledgeCreationReceipts,
} from './native-provider.js'
export type {
  KnowledgePagePublishedEvent,
  KnowledgeVersionCreatedEvent,
  KnowledgeVersionIndexedEvent,
  NativeKnowledgeProviderOptions,
  NativeKnowledgeProvider,
} from './native-provider.js'
export type {
  AgentCoreMigrationDraft,
  AgentCoreMigrationInput,
  AgentCoreMigrationResult,
} from './types.js'
export {
  canReadSpace,
  canWriteSpace,
  isSpaceInViewerTeam,
  loadSpaceViewer,
  pageSharedWithUser,
  canShareKnowledgePageWithPerson,
  isPersonalKnowledgeSpace,
  readableKnowledgeSpaceWhere,
  sharedPageIdsSql,
  sharesReachProject,
} from './access.js'
export type { KnowledgePageShareAccessLevel, SpaceViewerTeam } from './access.js'
export {
  countPageShares,
  findPageShare,
  listPageShares,
  listSharesForGrantee,
  mapPageShare,
  pageAncestorPaths,
  removePageShare,
  setPageShareAccess,
  sharedSubtreePageIds,
  upsertPageShare,
  viewerHoldsPageShare,
} from './page-shares.js'
export type { GranteeShareRow, KnowledgePageShareRow } from './page-shares.js'
// Mapper + include shape re-exported so callers that need to list pages by a
// filter the KnowledgeProvider interface doesn't expose (e.g. by taskId) can
// query knowledgePage directly and still get the same KnowledgePageRecord shape.
export {
  mapPage,
  mapSpace,
  mapVersion,
  pageInclude,
  spaceInclude,
  versionInclude,
} from './native-mappers.js'
export type { PageRow } from './native-mappers.js'
export type { SpaceViewer, SpaceViewerAgentScopes, SpaceViewerPrincipal } from './access.js'
export {
  readableSpaceIdsSql,
  readableSpaceIdsSqlForAgent,
  readableSpaceIdsSqlForViewer,
} from './native-search-access.js'
export { clampRecentLimit, listNativeRecentPages } from './native-recent-pages.js'
// The Finder's server-side reads (docs/plans/2026-09-16-documents-finder-ui/).
export {
  buildKnowledgeHome,
  clampLatestLimit,
  listNativeLatestPages,
  rootKindForSpace,
} from './native-latest-pages.js'
export type { ListLatestPagesInput } from './native-latest-pages.js'
export {
  indexingStateFor,
  indexingStatesFor,
  knowledgeExtractJobKey,
  knowledgeExtractRetryJobKey,
  latestKnowledgeExtractJob,
} from './native-indexing-status.js'
export type { IndexingStatusPage } from './native-indexing-status.js'
export { enrichKnowledgePageRecords, pageRowFactsFor } from './native-list-enrichment.js'
export {
  getKnowledgePageInfo,
  getKnowledgeSpaceInfo,
  SUBTREE_ROW_CAP,
} from './native-page-info.js'
export { buildKnowledgeRoot, ROOT_SHARED_SPACE_CAP } from './native-root.js'
export {
  documentSnippet,
  groupFusedChunksByPage,
  searchDocumentMatches,
  searchNativePagesHybrid,
  snippetAroundMatch,
  truncateSnippet,
} from './native-search-hybrid.js'
export type {
  DocumentSearchMatch,
  DocumentSearchQuery,
  DocumentSearchScope,
  GroupedPageHit,
} from './native-search-hybrid.js'
export { createDocumentSearchGenerator, searchDocumentsOnce } from './document-search-generator.js'
export type { DocumentSearchPage } from './document-search-generator.js'
export {
  extractWikilinks,
  replaceKnowledgePageLinks,
  resolveLinksToPage,
} from './native-links.js'
export type {
  ExtractedWikilink,
  ReplaceKnowledgePageLinksInput,
  ResolveLinksToPageInput,
} from './native-links.js'
export { listBacklinks } from './native-links-queries.js'
export type { BacklinkRow, ListBacklinksInput } from './native-links-queries.js'
export {
  KnowledgeConflictError,
  KnowledgeFileVersionConflictError,
  KnowledgePublicationConflictError,
  ProjectDocumentsUnavailableError,
  isKnowledgeConflictError,
  KnowledgeAnnotationError,
  isKnowledgeAnnotationError,
} from './errors.js'
export type { KnowledgeAnnotationErrorCode } from './errors.js'
export { createAnnotationService, findAnnotationLocation } from './annotations/service.js'
export type { AnnotationService } from './annotations/service.js'
export {
  DEFAULT_KNOWLEDGE_CHUNK_SIZE,
  DEFAULT_MIN_CHUNK_CHARACTERS,
  chunkKnowledgePageBody, chunkPlainText,
} from './chunking.js'
export type { ChunkKnowledgePageBodyOptions, KnowledgePageChunkDraft } from './chunking.js'
export { replaceKnowledgePageVersionChunks } from './native-chunks.js'
export { knowledgeEmbeddingJobKey } from './embedding-job.js'
export type { ChunkablePage } from './native-chunks.js'
export * from './sync-projection/index.js'
export {
  isMarkdownAttachment,
  isMarkdownFilename,
  markdownToHtml,
  MARKDOWN_IMPORT_MAX_BYTES,
  readCanonicalMarkdownAttachment,
  projectMarkdownAttachment,
} from './markdown-projection.js'
export type {
  CanonicalMarkdownSource,
  MarkdownAttachmentReader,
  MarkdownProjection,
} from './markdown-projection.js'
export {
  ensureAgentDocsSpace,
  ensureMyDocsSpace,
  ensureProjectDocumentsSpace,
  ensureProjectDocumentsSpaceInTransaction,
  resolveAgentDocumentProjectId,
} from './provisioning.js'
export type { EnsureSpaceResult } from './provisioning.js'
export {
  KnowledgeInferenceOriginError,
  requirePersistedKnowledgeOrigin,
  resolvePersistedKnowledgeOrigin,
} from './inference-origin.js'
export type { PersistedKnowledgeOriginInput } from './inference-origin.js'
export {
  htmlToPlainText,
  computeAnchor,
  relocateAnchor,
  ANCHOR_CONTEXT_LENGTH,
} from '@nessie/schemas'
export type {
  AnnotationAccess,
  AnnotationActor,
  AnnotationKind,
  AnnotationReaction,
  AnnotationRecord,
  AnnotationState,
  TextQuoteAnchor,
} from './annotations/types.js'
export type {
  AddedFileVersion,
  CreatePageInput,
  CreateSpaceInput,
  KnowledgeAuthorType,
  KnowledgeDocumentOrigin,
  KnowledgeDocumentRole,
  KnowledgeDocumentTrust,
  KnowledgePageKind,
  KnowledgePageRecord,
  KnowledgePageStatus,
  KnowledgePageTreeNode,
  KnowledgePageVersionRecord,
  KnowledgePageVersionBasisScope,
  KnowledgePageVersionDisclosureInput,
  KnowledgePageVersionDisclosureSource,
  KnowledgeProvider,
  KnowledgeProviderCapabilities,
  KnowledgeProviderKind,
  KnowledgeRecentPageRecord,
  KnowledgeScopeInput,
  KnowledgeSearchHit,
  KnowledgeSearchPassage,
  KnowledgeSensitivityTier,
  KnowledgeSpaceRecord,
  KnowledgeVisibility,
  HybridSearchPagesInput,
  ListPagesInput,
  ListRecentPagesInput,
  ListSpacesInput,
  MovePageInput,
  PublishPageInput,
  RestorePageVersionInput,
  SearchPagesInput,
  UpdatePageInput,
  UpdateSpaceInput,
} from './types.js'
export { KnowledgePageRevisionConflictError } from './types.js'
export type { VersionIntent } from './version-collapse.js'
export {
  classifyUpload,
  documentMime,
  DOCUMENT_MIME_BY_EXTENSION,
  DOCX_MIME,
  EXTRACTABLE_TEXT_EXTENSIONS,
  isExtractableUpload,
} from './extractable.js'
export type { ExtractKind } from './extractable.js'
export { isHtmlFilePage, readHtmlSource } from './html-source.js'
export type { HtmlSource, HtmlSourceRefusal, HtmlSourceStore } from './html-source.js'
// Cross-space move and copy (transfer.md §2–5). Each is a function of a
// `Prisma.TransactionClient`, so the API's synchronous path and the worker's
// batched one run the same statements rather than two drifting copies.
export {
  clearTransferStamp,
  collectTransferAttachmentIds,
  collectTransferSubtree,
  evaluateTransferRefusals,
  isValidTransferParent,
  loadTransferSpaceScope,
  lockKnowledgeSpaceTrees,
  nextTransferPosition,
  stampTransferOnRoots,
  TRANSFER_MAX_DEPTH,
} from './transfer/collect.js'
export type {
  TransferRefusal,
  TransferSpaceScope,
  TransferSubtreeNode,
} from './transfer/collect.js'
export { destinationScopeForSpace, findTransferBasisRefusal } from './transfer/basis-check.js'
export type {
  TransferBasisRefusal,
  TransferDestinationScope,
} from './transfer/basis-check.js'
export { applyTransferMove } from './transfer/move.js'
export type {
  ApplyTransferMoveInput,
  EndedShare,
  TransferMoveResult,
} from './transfer/move.js'
export {
  applyTransferCopyAttachments,
  planTransferCopy,
  rollbackTransferCopy,
} from './transfer/copy.js'
export type {
  PlanTransferCopyInput,
  TransferCopyAttachmentWork,
  TransferCopyFileOps,
  TransferCopyPlan,
} from './transfer/copy.js'
export { mergeVersionDisclosure, persistVersionDisclosure } from './version-disclosure.js'
export { canReadKnowledgePageVersion, knowledgeVersionBodyHolds } from './version-disclosure-access.js'
export { publishedPageProjection, publishedKnowledgeText, knowledgeVersionCaption } from './published-page-projection.js'
export {
  allKnowledgePageVersionsReadable,
  filterReadableKnowledgePages,
  readableKnowledgePage,
  readableKnowledgePageFromVersions,
  projectReadableKnowledgePage,
} from './readable-page.js'
export { readablePageTree } from './readable-page-tree.js'
export { readPageSteps, stepsFrom } from './page-steps.js'
export { listNativePageSummaries } from './native-page-summaries.js'
export type { ListPageSummariesInput } from './native-page-summaries.js'
export { readableKnowledgePageVersionsWhere, readableKnowledgeVersionWhere } from './version-disclosure-where.js'
export { readableKnowledgePageVersion, readableKnowledgePageVersions } from './readable-page-versions.js'
// Spreadsheets: the write door, the reads, versions and the live-lane payload
// builders. A separate namespace rather than a flat re-export — the surface is
// large and every name in it is spreadsheet-specific.
export * from './spreadsheet/index.js'
// Collaboration presence: the publish door and the snapshot collector every
// surface (documents, spreadsheets) shares. docs/standards/collaboration-presence.md
export {
  collabSurfaceForPage,
  createKnowledgePresenceService,
  createPresenceBudget,
  publishCollabPresence,
  publishCollabPresenceLeave,
  requestCollabPresence,
  type DocumentLanePublish,
  type KnowledgePresenceDeps,
  type KnowledgePresenceService,
  type PresenceBudget,
  type PublishCollabPresenceInput,
} from './collaboration/presence.js'
export {
  collectCollabPresence,
  type CollectCollabPresenceInput,
  type DocumentLaneSignal,
} from './collaboration/presence-collector.js'
export { resolveTaskSetDocumentSource, resolveTaskSetArtifactDestination } from './task-set-access.js'
export type {
  TaskSetKnowledgeAccess, TaskSetResolvedSource, TaskSetArtifactDestination,
} from './task-set-access.js'
export { iterateTaskSetSource, parseTaskSetSource, consumeTaskSetDisclosure } from './task-set-sources.js'
export type { TaskSetSourceDeps, TaskSetConsumedSourceSink } from './task-set-sources.js'
export { TaskSetSourceError, TASK_SET_SOURCE_LIMITS, taskSetCanonicalJson, taskSetHash } from './task-set-records.js'
export { finalizeTaskSetArtifact, taskSetArtifactPageId } from './task-set-artifacts.js'
export type { TaskSetArtifactDeps, TaskSetArtifactReceipt } from './task-set-artifacts.js'
export type { TaskSetArtifactRow, TaskSetArtifactFormat } from './task-set-output-render.js'
export { validateTaskSetArtifactRow } from './task-set-output-render.js'

export { readKnowledgeFileVersionAttachment, resolveKnowledgeFileVersionSource } from './document-version-source.js'
export { ensureKnowledgeFolder, knowledgeFolderAudienceKey, loadKnowledgeFolderAudience } from './ensure-folder.js'

export { lockNativePage } from './native-page-lock.js'

export * from './project-body-disclosure.js'
export { releasedPublishedPage, releasedProjectBodyProjection } from './project-body-projection.js'
export { wireframeRouteIndex } from './wireframe-route-index.js'

// Folder sync: the Documents change journal and archive operations.
export * from './change-journal.js'
export * from './page-history.js'
export {
  archivePage,
  archivePageInTransaction,
  KnowledgeArchiveSubtreeChangedError,
  restoreArchivedPage,
  type ArchivePageInTransactionOptions,
  type RestoreArchivedPageOptions,
} from './native-page-archive.js'
export { movePageInTransaction } from './native-provider.js'
export {
  addFileVersionInTransaction,
  markdownProjectionForAttachment,
  updatePageInTransaction,
  withVersionNumberRetry,
} from './native-version-writer.js'
export type { ArchivePageOptions, KnowledgeSpaceChangeOptions } from './types.js'
export { readWorkbookPreview } from './workbook-preview.js'
export {
  openTableImportAttachment, openTableImportFile, tableImportFormatOf, TableImportFileError,
  type TableImportFileCell, type TableImportFileFormat,
} from './table-import-file.js'

export { renderAnnotatedWorkbook } from './annotated-workbook.js'
export type { OriginalWorkbook, WorkbookRowProgress } from './annotated-workbook.js'
export { readWorkbookProgress, WORKBOOK_PROGRESS_FIELDS } from './workbook-progress.js'

export { getSpace as readNativeKnowledgeSpace } from './native-space-operations.js'

export { DOCX_IMPORT_MAX_BYTES, DOCX_IMPORT_BODY_MAX_BYTES, isDocxAttachment } from './docx-import.js'

export { purgeArchiveFileCleanups } from './archive-file-cleanup.js'

export { expireKnowledgePublicationReviews, lockKnowledgePublicationReview,
  pendingKnowledgePublication } from './publication-review.js'

export { webPageFaults } from './web-page-check.js'
export { mendPageColours } from './web-page-colours.js'
export { fillWebPageAddresses, withWebPageAddresses, type WebPageAddresses } from './web-page-addresses.js'
export {
  WEB_PAGE_BASE_CSS, foldWebPageBase, unfoldWebPageBase, withFilledDrawings, withWebPageBase,
} from './web-page-base.js'
