// One browser-safe format contract shared by uploads, workers and previews.
export { DOCX_MIME, EXTRACTABLE_TEXT_EXTENSIONS, DOCUMENT_MIME_BY_EXTENSION,
  documentMime, classifyUpload, isExtractableUpload, type ExtractKind } from '@nessie/schemas'
