export type { FidelityLossReason } from './document-model.js'
export {
  documentFidelity,
  documentFidelityReport,
  normalizeHtml,
  type DocumentFidelity,
  type DocumentFidelityReport,
} from './fidelity.js'
export { htmlToMarkdown, markdownToDocumentHtml } from './html-markdown.js'
export {
  canonicalXlsx,
  digestStream,
  documentRendition,
  fileRenditionMetadata,
  sha256Hex,
  spreadsheetRendition,
  type DocumentRendition,
  type FileRenditionMetadata,
  type SyncRendition,
} from './renditions.js'
