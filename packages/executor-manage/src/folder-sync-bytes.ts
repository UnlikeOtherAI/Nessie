import { Readable, Transform } from 'node:stream'

import type { PrismaClient } from '@prisma/client'
import { recordStorageTransferUsage } from '@nessie/runtime'
import {
  FOLDER_SYNC_ENVELOPE_HEADER_MAX_BYTES,
  FolderSyncDownloadEnvelopeSchema,
  FolderSyncUploadPartEnvelopeSchema,
  folderSyncDownloadEtag,
  type FolderSyncDownloadEnvelope,
  type FolderSyncUploadPartEnvelope,
} from '@nessie/schemas'

import { admitFolderSyncRequest, folderSyncAttribution } from './folder-sync-authority.js'
import { folderSyncError } from './folder-sync-errors.js'
import {
  effectiveIncludeSensitive,
  listMirroredSpaces,
  mirroredPageWhere,
  readMirroredPages,
  readVersion,
  renderVersion,
} from './folder-sync-projection.js'
import type { FolderSyncReadDeps } from './folder-sync-snapshot.js'

/**
 * `GET /api/executor-daemon/sync/pages/:pageId/versions/:versionId/bytes`.
 *
 * A GET carries no body to sign, so the signed envelope travels in
 * `x-nessie-executor-sync` (its canonical JSON) and its signature in
 * `x-nessie-executor-signature`; both are checked before anything is read.
 * The bytes are bound to the immutable version: a document or spreadsheet is
 * rendered by the same function its snapshot hash was computed with, a file
 * is its stored bytes. `Range` (one range) is honoured, the `ETag` names the
 * version and the hash, and every byte served is accounted to the owner
 * (`recordStorageTransferUsage`, `source: executor.folder_sync`).
 */

/** Parse and bind a byte route's header envelope. Throws `ENVELOPE_INVALID`. */
export const parseFolderSyncEnvelope = <T extends 'download' | 'upload_part'>(
  operation: T,
  header: string | string[] | undefined,
  signature: string | string[] | undefined,
): { envelope: T extends 'download' ? FolderSyncDownloadEnvelope : FolderSyncUploadPartEnvelope; signature: string } => {
  const invalid = () => folderSyncError('ENVELOPE_INVALID', 'The request envelope is missing or malformed.')
  if (typeof header !== 'string' || typeof signature !== 'string' || signature.length > 512
    || Buffer.byteLength(header, 'utf8') > FOLDER_SYNC_ENVELOPE_HEADER_MAX_BYTES) throw invalid()
  let value: unknown
  try { value = JSON.parse(header) } catch { throw invalid() }
  const schema = operation === 'download' ? FolderSyncDownloadEnvelopeSchema : FolderSyncUploadPartEnvelopeSchema
  const parsed = schema.safeParse(value)
  if (!parsed.success) throw invalid()
  return { envelope: parsed.data as never, signature }
}

export type FolderSyncByteRange = { start: number; end: number }

/** One `bytes=` range of `length`; null serves everything, `'unsatisfiable'` is a 416. */
export const parseByteRange = (header: string | undefined, length: number): FolderSyncByteRange | null | 'unsatisfiable' => {
  if (!header) return null
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!match || (match[1] === '' && match[2] === '')) return null
  if (match[1] === '') {
    const suffix = Number(match[2])
    if (suffix === 0) return 'unsatisfiable'
    return length === 0 ? 'unsatisfiable' : { start: Math.max(0, length - suffix), end: length - 1 }
  }
  const start = Number(match[1])
  const end = match[2] === '' ? length - 1 : Math.min(Number(match[2]), length - 1)
  if (!Number.isSafeInteger(start) || start >= length || end < start) return 'unsatisfiable'
  return { start, end }
}

/** Skip to `start` and stop after `end`, without buffering the stream. */
const sliceStream = (source: Readable, range: FolderSyncByteRange): Readable => {
  let offset = 0
  const slicer = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      const from = Math.max(range.start - offset, 0)
      const to = Math.min(range.end + 1 - offset, chunk.length)
      offset += chunk.length
      if (to > from) this.push(chunk.subarray(from, to))
      if (offset > range.end) {
        source.unpipe(slicer)
        source.destroy()
        this.push(null)
      }
      callback()
    },
  })
  source.on('error', (error) => slicer.destroy(error))
  return source.pipe(slicer)
}

export type FolderSyncDownload = {
  status: 200 | 206 | 416
  headers: Record<string, string>
  body: Buffer | Readable | null
}

export const readFolderSyncVersionBytes = async (
  prisma: PrismaClient,
  deps: FolderSyncReadDeps,
  input: {
    pageId: string
    versionId: string
    envelopeHeader: string | string[] | undefined
    signatureHeader: string | string[] | undefined
    range?: string
  },
  now = new Date(),
): Promise<FolderSyncDownload> => {
  const { envelope, signature } = parseFolderSyncEnvelope('download', input.envelopeHeader, input.signatureHeader)
  if (envelope.pageId !== input.pageId || envelope.versionId !== input.versionId) {
    throw folderSyncError('ENVELOPE_INVALID', 'The envelope names another version.')
  }
  const admission = await admitFolderSyncRequest(prisma, deps, { ...envelope, signature, payload: envelope }, 'read', now)
  const organizationId = admission.executor.organizationId
  const includeSensitive = await effectiveIncludeSensitive(prisma, admission.sync)
  const mirrored = await listMirroredSpaces(prisma, {
    organizationId, ownerUserId: admission.sync.ownerUserId, viewer: admission.viewer, includeSensitive,
  })
  const { pages } = await readMirroredPages(prisma, deps, {
    viewer: admission.viewer,
    where: { organizationId, id: input.pageId, ...mirroredPageWhere([...mirrored.spaces.keys()], includeSensitive) },
  })
  const page = pages[0]
  if (!page || page.record.kind === 'folder') throw folderSyncError('NOT_FOUND', 'The page is not in this mirror.')
  // A read-only published mirror serves its published version and nothing older.
  const version = page.publishedOnly
    ? (page.head?.id === input.versionId ? page.head : null)
    : await readVersion(prisma, input.pageId, input.versionId)
  if (!version) throw folderSyncError('NOT_FOUND', 'The version is not in this mirror.')
  const rendered = await renderVersion(prisma, deps, page.record, version).catch(() => {
    throw folderSyncError('NOT_FOUND', 'The bytes of this version cannot be read.')
  })
  const etag = folderSyncDownloadEtag(rendered.versionId, rendered.contentHash)
  const range = parseByteRange(input.range, rendered.byteLength)
  const common = {
    'accept-ranges': 'bytes',
    'content-type': rendered.mime,
    'cache-control': 'private, no-store',
    etag,
  }
  if (range === 'unsatisfiable') {
    return { status: 416, headers: { ...common, 'content-range': `bytes */${rendered.byteLength}` }, body: null }
  }
  const start = range?.start ?? 0
  const end = range?.end ?? rendered.byteLength - 1
  const served = Math.max(0, end - start + 1)
  let body: Buffer | Readable
  if (rendered.bytes) {
    body = rendered.bytes.subarray(start, end + 1)
  } else {
    const opened = await deps.fileService.openStream(rendered.attachmentId!, organizationId)
    if (!opened) throw folderSyncError('NOT_FOUND', 'The stored bytes are missing.')
    body = range ? sliceStream(opened.stream, range) : opened.stream
  }
  await recordStorageTransferUsage(prisma, {
    attribution: folderSyncAttribution(admission),
    bytes: served,
    operation: 'download',
    metadata: { source: 'executor.folder_sync', executorId: admission.executor.id },
  })
  return {
    status: range ? 206 : 200,
    headers: {
      ...common,
      'content-length': String(served),
      ...(range ? { 'content-range': `bytes ${start}-${end}/${rendered.byteLength}` } : {}),
    },
    body,
  }
}
