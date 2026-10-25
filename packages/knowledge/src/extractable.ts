/**
 * Which uploads are worth deterministic text extraction, in one place.
 *
 * This predicate used to exist twice — once in the API route, to avoid
 * enqueuing dead-end `knowledge.extract` jobs, and once in the worker, as a
 * defensive re-check of a job that an older build (or a hand insert) may have
 * enqueued. Keeping the two copies in step was a comment, not a mechanism, and
 * a third reader now needs the same answer: the Finder row says "Not indexed —
 * unsupported" out loud, so a drift between the copies would make the screen
 * lie about a file that is in fact being indexed.
 *
 * The worker keeps its defensive re-check. It just re-checks against this
 * function instead of against a second list.
 *
 * Markdown never reaches this predicate: `knowledge-base-files.ts`
 * short-circuits it into a native document before a file-node page exists.
 */

export const DOCX_MIME =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

export const EXTRACTABLE_TEXT_EXTENSIONS: ReadonlySet<string> = new Set([
  'txt', 'csv', 'tsv', 'json', 'jsonl', 'yaml', 'yml', 'xml', 'html', 'htm', 'css',
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'py', 'rb', 'php', 'go', 'rs', 'java',
  'c', 'h', 'cpp', 'hpp', 'cs', 'swift', 'kt', 'sh', 'bash', 'sql', 'toml', 'ini',
  'log', 'env', 'conf', 'properties',
])

/** How the extract job must read an upload's bytes, or that it must not. */
export type ExtractKind = 'text' | 'pdf' | 'docx' | 'document' | 'unsupported'

/** Binary/container formats understood by the worker's local document readers. */
export const DOCUMENT_MIME_BY_EXTENSION: Readonly<Record<string, string>> = {
  doc: 'application/msword',
  dot: 'application/msword',
  docm: 'application/vnd.ms-word.document.macroEnabled.12',
  dotx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.template',
  dotm: 'application/vnd.ms-word.template.macroEnabled.12',
  rtf: 'application/rtf',
  odt: 'application/vnd.oasis.opendocument.text',
  ott: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel',
  xlsm: 'application/vnd.ms-excel.sheet.macroEnabled.12',
  xlsb: 'application/vnd.ms-excel.sheet.binary.macroEnabled.12',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  ppt: 'application/vnd.ms-powerpoint',
  pptm: 'application/vnd.ms-powerpoint.presentation.macroEnabled.12',
  ppsx: 'application/vnd.openxmlformats-officedocument.presentationml.slideshow',
  pages: 'application/x-iwork-pages-sffpages',
  numbers: 'application/x-iwork-numbers-sffnumbers',
  key: 'application/x-iwork-keynote-sffkey',
  epub: 'application/epub+zip',
  fb2: 'application/x-fictionbook+xml',
  eml: 'message/rfc822',
  msg: 'application/vnd.ms-outlook',
  hwp: 'application/x-hwp',
  hwpx: 'application/vnd.hancom.hwpx',
}

const documentMimes = new Set([
  ...Object.values(DOCUMENT_MIME_BY_EXTENSION).map(value => value.toLowerCase()),
  'text/rtf', 'application/vnd.apple.pages', 'application/vnd.apple.numbers', 'application/vnd.apple.keynote',
  'application/vnd.oasis.opendocument.text-template',
])

const mimeAliases: Readonly<Record<string, string>> = {
  'application/vnd.apple.pages': DOCUMENT_MIME_BY_EXTENSION.pages!,
  'application/vnd.apple.numbers': DOCUMENT_MIME_BY_EXTENSION.numbers!,
  'application/vnd.apple.keynote': DOCUMENT_MIME_BY_EXTENSION.key!,
  'text/rtf': 'application/rtf',
  'application/vnd.oasis.opendocument.text-template': 'application/vnd.oasis.opendocument.text',
}

export const documentMime = (filename: string, mime: string): string =>
  DOCUMENT_MIME_BY_EXTENSION[extensionOf(filename) ?? '']
    ?? mimeAliases[mime.split(';')[0]!.trim().toLowerCase()] ?? mime.split(';')[0]!.trim().toLowerCase()

const extensionOf = (filename: string): string | undefined =>
  filename.includes('.') ? filename.split('.').pop()?.toLowerCase() : undefined

export const classifyUpload = (filename: string, mime: string): ExtractKind => {
  mime = mime.split(';')[0]!.trim().toLowerCase()
  const ext = extensionOf(filename)
  if (mime === 'application/pdf' || ext === 'pdf') return 'pdf'
  if (mime === DOCX_MIME || ext === 'docx') return 'docx'
  if ((ext !== undefined && DOCUMENT_MIME_BY_EXTENSION[ext]) || documentMimes.has(mime)) return 'document'
  if (mime.startsWith('text/') || (ext !== undefined && EXTRACTABLE_TEXT_EXTENSIONS.has(ext))) {
    return 'text'
  }
  return 'unsupported'
}

export const isExtractableUpload = (filename: string, mime: string): boolean =>
  classifyUpload(filename, mime) !== 'unsupported'
