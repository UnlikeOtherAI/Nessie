import {
  DRIVE_API_BASE,
  requestBytes,
  requestJson,
  type FetchLike,
} from '../http.js'

/**
 * Google Drive reads, on the person's own token: search, one file's details,
 * a Google Docs, Sheets or Slides file exported as text, and an uploaded
 * file's bytes. Every address is built here from fixed bases; a model-supplied
 * value only ever becomes an encoded path segment or a quoted query literal.
 */

export const GOOGLE_DOC_MIME = 'application/vnd.google-apps.document'
export const GOOGLE_SHEET_MIME = 'application/vnd.google-apps.spreadsheet'
export const GOOGLE_SLIDES_MIME = 'application/vnd.google-apps.presentation'
export const GOOGLE_FOLDER_MIME = 'application/vnd.google-apps.folder'
const GOOGLE_NATIVE_PREFIX = 'application/vnd.google-apps.'

export const DRIVE_FILE_KINDS = {
  document: GOOGLE_DOC_MIME,
  folder: GOOGLE_FOLDER_MIME,
  pdf: 'application/pdf',
  presentation: GOOGLE_SLIDES_MIME,
  spreadsheet: GOOGLE_SHEET_MIME,
} as const
export type DriveFileKind = keyof typeof DRIVE_FILE_KINDS

export type DriveFileSummary = {
  id: string
  name: string
  mimeType: string
  modifiedTime?: string
  sizeBytes?: number
  webViewLink?: string
  owners: string[]
}

export type DriveFileDetail = DriveFileSummary & {
  createdTime?: string
  description?: string
  lastModifiedBy?: string
  parents: string[]
  shared: boolean
  canDownload: boolean
}

const auth = (accessToken: string): Record<string, string> => ({ authorization: `Bearer ${accessToken}` })

const SUMMARY_FIELDS = 'id,name,mimeType,modifiedTime,size,webViewLink,owners(displayName,emailAddress)'
const DETAIL_FIELDS = `${SUMMARY_FIELDS},createdTime,description,parents,shared,`
  + 'lastModifyingUser(displayName,emailAddress),capabilities(canDownload)'

/** A listing or a file's details is small JSON; a larger answer is not a Drive file listing. */
const METADATA_MAX_BYTES = 2 * 1024 * 1024

/** Drive's query language quotes literals in single quotes and escapes with a backslash. */
const quoted = (value: string): string => `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`

type RawPerson = { displayName?: unknown; emailAddress?: unknown }
type RawFile = {
  id?: unknown; name?: unknown; mimeType?: unknown; modifiedTime?: unknown; size?: unknown
  webViewLink?: unknown; owners?: RawPerson[]; createdTime?: unknown; description?: unknown
  parents?: unknown[]; shared?: unknown; lastModifyingUser?: RawPerson; capabilities?: { canDownload?: unknown }
}

const person = (raw: RawPerson | undefined): string | undefined => {
  const name = typeof raw?.displayName === 'string' ? raw.displayName : undefined
  const email = typeof raw?.emailAddress === 'string' ? raw.emailAddress : undefined
  if (name && email) return `${name} <${email}>`
  return name ?? email
}

const toSummary = (raw: RawFile): DriveFileSummary | null => {
  if (typeof raw.id !== 'string' || typeof raw.mimeType !== 'string') return null
  const size = typeof raw.size === 'string' ? Number(raw.size) : Number.NaN
  return {
    id: raw.id,
    name: typeof raw.name === 'string' ? raw.name : raw.id,
    mimeType: raw.mimeType,
    ...(typeof raw.modifiedTime === 'string' ? { modifiedTime: raw.modifiedTime } : {}),
    ...(Number.isFinite(size) ? { sizeBytes: size } : {}),
    ...(typeof raw.webViewLink === 'string' ? { webViewLink: raw.webViewLink } : {}),
    owners: (raw.owners ?? []).flatMap((owner) => person(owner) ?? []),
  }
}

export type DriveSearchInput = {
  /** Words anywhere in a file's name or content. */
  text?: string
  /** Words in the file's name. */
  name?: string
  kind?: DriveFileKind
  /** Only the files directly inside this folder. */
  folderId?: string
  /** RFC 3339; only files changed after it. */
  modifiedAfter?: string
  pageSize: number
  pageToken?: string
}

/** The `q` Drive is asked, built only from typed fields; trashed files are never listed. */
export const driveSearchQuery = (input: DriveSearchInput): string => {
  const clauses = ['trashed = false']
  if (input.text) clauses.push(`fullText contains ${quoted(input.text)}`)
  if (input.name) clauses.push(`name contains ${quoted(input.name)}`)
  if (input.kind) clauses.push(`mimeType = ${quoted(DRIVE_FILE_KINDS[input.kind])}`)
  if (input.folderId) clauses.push(`${quoted(input.folderId)} in parents`)
  if (input.modifiedAfter) clauses.push(`modifiedTime > ${quoted(input.modifiedAfter)}`)
  return clauses.join(' and ')
}

export const searchDriveFiles = async (
  fetchImpl: FetchLike,
  accessToken: string,
  input: DriveSearchInput,
): Promise<{ files: DriveFileSummary[]; nextPageToken?: string; incomplete: boolean }> => {
  const params = new URLSearchParams({
    q: driveSearchQuery(input),
    pageSize: String(input.pageSize),
    fields: `nextPageToken,incompleteSearch,files(${SUMMARY_FIELDS})`,
    corpora: 'allDrives',
    includeItemsFromAllDrives: 'true',
    supportsAllDrives: 'true',
  })
  // A full-text search comes back by relevance; anything else newest first.
  if (!input.text) params.set('orderBy', 'modifiedTime desc')
  if (input.pageToken) params.set('pageToken', input.pageToken)
  const { body } = await requestJson(fetchImpl, 'drive.files.list', `${DRIVE_API_BASE}/files?${params}`, {
    headers: auth(accessToken),
    maxResponseBytes: METADATA_MAX_BYTES,
  })
  const raw = body as { files?: RawFile[]; nextPageToken?: unknown; incompleteSearch?: unknown }
  return {
    files: (raw.files ?? []).flatMap((file) => toSummary(file) ?? []),
    ...(typeof raw.nextPageToken === 'string' ? { nextPageToken: raw.nextPageToken } : {}),
    incomplete: raw.incompleteSearch === true,
  }
}

export const getDriveFile = async (
  fetchImpl: FetchLike,
  accessToken: string,
  fileId: string,
): Promise<DriveFileDetail> => {
  const params = new URLSearchParams({ fields: DETAIL_FIELDS, supportsAllDrives: 'true' })
  const { body } = await requestJson(
    fetchImpl,
    'drive.files.get',
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?${params}`,
    { headers: auth(accessToken), maxResponseBytes: METADATA_MAX_BYTES },
  )
  const raw = body as RawFile
  const summary = toSummary(raw)
  if (!summary) throw new Error('[comms-google] drive.files.get returned no file')
  const lastModifiedBy = person(raw.lastModifyingUser)
  return {
    ...summary,
    ...(typeof raw.createdTime === 'string' ? { createdTime: raw.createdTime } : {}),
    ...(typeof raw.description === 'string' && raw.description ? { description: raw.description } : {}),
    ...(lastModifiedBy ? { lastModifiedBy } : {}),
    parents: (raw.parents ?? []).filter((parent): parent is string => typeof parent === 'string'),
    shared: raw.shared === true,
    canDownload: raw.capabilities?.canDownload !== false,
  }
}

/**
 * The plain-text form Drive exports a Google file as, or null for a Google
 * file that has none (a drawing, a form, a shortcut). A spreadsheet exports
 * its first tab only, which is what Drive's CSV export does.
 */
export const textExportMime = (mimeType: string): 'text/plain' | 'text/csv' | null => {
  if (mimeType === GOOGLE_DOC_MIME || mimeType === GOOGLE_SLIDES_MIME) return 'text/plain'
  if (mimeType === GOOGLE_SHEET_MIME) return 'text/csv'
  return null
}

export const isGoogleNativeFile = (mimeType: string): boolean => mimeType.startsWith(GOOGLE_NATIVE_PREFIX)

/**
 * A Google file's text through Drive's export, at most `maxBytes` of it. The
 * stream is stopped at the bound and the answer says it was cut.
 */
export const exportDriveFileText = async (
  fetchImpl: FetchLike,
  accessToken: string,
  input: { fileId: string; exportMime: 'text/plain' | 'text/csv'; maxBytes: number },
): Promise<{ bytes: Buffer; truncated: boolean }> =>
  requestBytes(
    fetchImpl,
    'drive.files.export',
    `${DRIVE_API_BASE}/files/${encodeURIComponent(input.fileId)}/export?`
      + new URLSearchParams({ mimeType: input.exportMime }),
    { headers: auth(accessToken), maxBytes: input.maxBytes, overflow: 'truncate' },
  )

/**
 * An uploaded (not Google-native) file's bytes. `truncate` reads a text
 * file's first `maxBytes`; `refuse` is for keeping a file, which must never
 * be stored cut short.
 */
export const downloadDriveFile = async (
  fetchImpl: FetchLike,
  accessToken: string,
  input: { fileId: string; maxBytes: number; overflow: 'refuse' | 'truncate' },
): Promise<{ bytes: Buffer; truncated: boolean }> =>
  requestBytes(
    fetchImpl,
    'drive.files.download',
    `${DRIVE_API_BASE}/files/${encodeURIComponent(input.fileId)}?`
      + new URLSearchParams({ alt: 'media', supportsAllDrives: 'true' }),
    { headers: auth(accessToken), maxBytes: input.maxBytes, overflow: input.overflow },
  )
