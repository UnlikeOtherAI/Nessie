/**
 * Public cross-section facade for the `knowledge` section.
 *
 * Every other API section that needs knowledge, attachment, document-stream,
 * or spreadsheet helpers must import them exclusively through this module.
 * When `knowledge` is extracted into its own server, these exports form the
 * typed inter-service client boundary.
 */
export type { KnowledgeSectionDeps } from './deps.js'
export {
  createKnowledgeAccess,
  type KnowledgeRouteDeps,
} from './routes/knowledge-base-access.js'
export {
  createSpreadsheetRouteContext,
  SPREADSHEET_COMPACT_TOPIC,
  type SpreadsheetRouteContext,
} from './routes/knowledge-spreadsheets-context.js'
export {
  ATTACHMENT_CACHE_CONTROL,
  enqueueAttachmentThumbnail,
  sendAttachmentDownload,
  sendFileServiceError,
  type AttachmentTransferUsage,
} from './routes/uploads.js'
export {
  canAccessAttachment,
  canAccessEmailAttachment,
  canAccessExecutorCommandAttachment,
  canAccessMessageAttachment,
  canReadRunExecutorImages,
  isRelinkableAttachment,
} from './services/attachments.js'
export {
  getThreadDocumentStream,
  listThreadDocumentStreams,
  retargetDocumentStream,
  type DocumentStreamActionContext,
  type DocumentStreamKnowledgeAccess,
  type DocumentStreamRetargetOutcome,
} from './services/document-streams.js'
export {
  KnowledgeFileRowError,
  storeFileWithRollback,
  type StoreFileWithRollbackInput,
  type StoreFileWithRollbackOutcome,
} from './services/knowledge-file-store.js'
export {
  enterKnowledgeInferenceActorContext,
  getKnowledgeInferenceActorContext,
  requireApiKnowledgeInferenceOrigin,
  runKnowledgeInferenceRequestContext,
  withKnowledgeInferenceActorContext,
} from './services/knowledge-inference-origin.js'
