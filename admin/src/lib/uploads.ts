import { assertCurrentTeamContent, readTeamContentContext, type TeamContentContext } from './team-content-context'
import { AttachmentRecordSchema, createApiResponseSchema, type ApiResponse, type AttachmentRecord } from '@nessie/schemas'
import { getBaseUrl } from './api-client'
import {
  downloadNativeFile, readNativeDownloadBlob, usesNativeFileDownload,
} from './native-file-download'

/**
 * **Every download helper below must follow redirects, and none may set
 * `redirect: 'manual'`.**
 *
 * A download past `storage.signedDownloadMinBytes` is answered by the API as a
 * `302` to a short-lived signed URL on the object store, so the API stops being
 * the pipe for a multi-GiB transfer (docs/standards/horizontal-scaling/overview.md
 * invariant 7). `fetch` follows that by default and drops the `Authorization`
 * header on the cross-origin hop, which is what we want — but it means the
 * store's response has to carry an `Access-Control-Allow-Origin` covering this
 * origin. That is the deployment's side of the bargain, asserted by setting
 * `NESSIE_STORAGE_PUBLIC_ENDPOINT` at all; a deployment that has not set it
 * proxies every download and none of this applies.
 */

export type { AttachmentRecord } from '@nessie/schemas'

const sendMultipart = async (
  method: 'POST' | 'PUT',
  path: string,
  file: File,
  token: string | null,
  fields?: Record<string, string>,
): Promise<{ context: TeamContentContext; response: Response }> => {
  const context = readTeamContentContext()
  const form = new FormData()
  form.append('file', file)
  if (fields) {
    for (const [key, value] of Object.entries(fields)) form.append(key, value)
  }
  const headers = new Headers()
  if (token) headers.set('authorization', `Bearer ${token}`)
  const response = await fetch(`${getBaseUrl()}${path}`, {
    body: form,
    headers,
    method,
    signal: context.signal,
  })
  return { context, response }
}

export const putMultipart = async <TData>(
  path: string,
  file: File,
  fields: Record<string, string>,
  token: string | null,
): Promise<TData> => {
  const { context, response } = await sendMultipart('PUT', path, file, token, fields)
  if (!response.ok) {
    const text = await response.text()
    throw new Error(text || `${response.status} ${response.statusText}`)
  }
  const payload = (await response.json()) as ApiResponse<TData>
  assertCurrentTeamContent(context)
  return payload.data
}

export const uploadAttachment = async (
  file: File,
  token: string | null,
): Promise<AttachmentRecord> => {
  const { context, response } = await sendMultipart('POST', '/api/v1/knowledge/uploads', file, token)
  if (!response.ok) {
    const text = await response.text()
    throw new Error(text || `${response.status} ${response.statusText}`)
  }
  const payload = createApiResponseSchema(AttachmentRecordSchema).parse(await response.json())
  assertCurrentTeamContent(context)
  return payload.data
}

const uploadRelayedAvatar = async (
  path: string,
  file: File,
  token: string | null,
): Promise<void> => {
  const { response } = await sendMultipart('PUT', path, file, token)
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as { error?: { message?: string } } | null
    throw new Error(payload?.error?.message || `${response.status} ${response.statusText}`)
  }
}

export const uploadTeamAvatar = (file: File, token: string | null): Promise<void> =>
  uploadRelayedAvatar('/api/v1/identity/team/avatar', file, token)

/** Replace the signed-in person's UnlikeOtherAI-hosted profile photo. */
export const uploadMyUoaAvatar = (file: File, token: string | null): Promise<void> =>
  uploadRelayedAvatar('/api/auth/me/avatar/uoa', file, token)

// URL the browser can use to fetch attachment bytes (image preview / download).
export const attachmentUrl = (id: string): string => `${getBaseUrl()}/api/attachments/${id}`

// Paths (not absolute URLs) for the authed-fetch hooks below.
export const attachmentPath = (id: string): string => `/api/attachments/${id}`
export const attachmentThumbnailPath = (id: string): string =>
  `/api/attachments/${id}/thumbnail`

/**
 * Where an attachment's inline preview comes from: its thumbnail when it has
 * one, else the original for an image (stored before thumbnails existed, which
 * are never backfilled), else nowhere — the caller draws a file glyph or pill.
 */
export const attachmentPreviewPath = (
  attachment: Pick<AttachmentRecord, 'hasThumbnail' | 'id' | 'kind'>,
): string | null => attachment.hasThumbnail
  ? attachmentThumbnailPath(attachment.id)
  : attachment.kind === 'image' ? attachmentPath(attachment.id) : null

// Fetch authenticated bytes, then hand them to the native save/share bridge or
// a transient browser download link. Never navigate the WebView to a blob URL.
export const downloadAuthedPath = async (
  path: string,
  filename: string,
  token: string | null,
): Promise<void> => {
  const context = readTeamContentContext()
  const native = usesNativeFileDownload()
  const headers = new Headers()
  if (token) headers.set('authorization', `Bearer ${token}`)
  const res = await fetch(`${getBaseUrl()}${path}`, { headers, signal: context.signal })
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`)
  const blob = native ? await readNativeDownloadBlob(res) : await res.blob()
  await saveDownloadBlob(blob, filename, context)
}

/** A document number such as "J/000001" carries path separators, which the phone app's save sheet refuses. */
const downloadFileName = (filename: string): string => filename.replace(/[\u0000-\u001f\u007f\\/]/g, '-')

/** Save generated exports through the same browser/native owner as downloaded files. */
export const saveDownloadBlob = async (
  blob: Blob, filename: string, context: TeamContentContext,
): Promise<void> => {
  assertCurrentTeamContent(context)
  const name = downloadFileName(filename)
  if (await downloadNativeFile(blob, name, context.signal)) return
  assertCurrentTeamContent(context)
  saveBrowserDownloadBlob(blob, name)
}

export const saveBrowserDownloadBlob = (blob: Blob, filename: string): void => {
  const objectUrl = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = objectUrl
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(objectUrl)
}

/** Bounded authenticated bytes for an in-memory export, fenced to its original team. */
export const readExportBytes = async (
  path: string, token: string | null, maxBytes: number, context: TeamContentContext,
): Promise<Uint8Array> => {
  assertCurrentTeamContent(context)
  const headers = new Headers()
  if (token) headers.set('authorization', `Bearer ${token}`)
  const response = await fetch(`${getBaseUrl()}${path}`, { headers, signal: context.signal })
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`)
  if (Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel()
    throw new RangeError('export-size')
  }
  if (!response.body) return new Uint8Array()
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maxBytes) {
        await reader.cancel()
        throw new RangeError('export-size')
      }
      chunks.push(value)
    }
  } finally { reader.releaseLock() }
  assertCurrentTeamContent(context)
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length }
  return bytes
}
