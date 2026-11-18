import { Readable } from 'node:stream'

import {
  downloadDriveFile,
  exportDriveFileText,
  getDriveFile,
  GoogleResponseTooLargeError,
  isGoogleNativeFile,
  searchDriveFiles,
  textExportMime,
} from '@nessie/comms-google'
import { attributionFromActorContext } from '@nessie/runtime'
import { DIRECT_DOCUMENT_READ_MAX_BYTES } from '@nessie/schemas'
import { z } from 'zod'

import { FETCHED_FILE_MAX_BYTES, fileServiceFor } from '../file-service.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { loadGoogleCredential, recordGoogleRead, resolveGoogleActingUserId } from './google-access.js'
import { googleFetch } from './google-fetch.js'
import { parseAttachmentTextRange } from './attachment-text.js'
import { documentReadKind, readDocumentBytesAsText } from './document-bytes-text.js'
import { callGoogle, fileIdFrom, type GoogleFileToolDependencies } from './google-file-common.js'

/**
 * The Google Drive tools: search, a file's details, its text, and saving an
 * uploaded file so `attachment_read` can read it.
 *
 * Each acts as the requesting person through `drive.read` alone. The owner's
 * `user` scope enters the run's disclosure sink as soon as the credential is
 * known, before any byte of Drive is read, exactly as a Gmail read does: an
 * agent answering from your Drive answers you.
 */

const DRIVE = { capabilityId: 'drive.read', product: 'drive' } as const

const SearchSchema = z.object({
  text: z.string().trim().min(1).max(300).optional(),
  name: z.string().trim().min(1).max(300).optional(),
  kind: z.enum(['document', 'spreadsheet', 'presentation', 'folder', 'pdf']).optional(),
  folderId: z.string().regex(/^[A-Za-z0-9_-]{1,200}$/).optional(),
  modifiedAfter: z.string().datetime({ offset: true }).optional(),
  pageSize: z.number().int().min(1).max(25).default(10),
  pageToken: z.string().min(1).max(2000).optional(),
}).strict()

const FileSchema = z.object({ file: z.string().min(1).max(2000) }).strict()
const ReadSchema = FileSchema.extend({ offset: z.number().optional(), limit: z.number().optional() }).strict()

/** The owner's credential with their scope already in the run's basis: every caller here reads Drive. */
const driveAccess = async (context: BuiltinToolRuntimeContext, dependencies: GoogleFileToolDependencies) => {
  const userId = resolveGoogleActingUserId(context)
  const credential = await (dependencies.credentialFor ?? loadGoogleCredential)(context, 'drive.read', userId)
  recordGoogleRead(context, credential.ownerUserId)
  return {
    fetchImpl: dependencies.fetchImpl ?? googleFetch,
    scope: { ...DRIVE, ownerUserId: credential.ownerUserId },
    token: credential.credential.accessToken,
  }
}

export const runGoogleDriveSearchTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  dependencies: GoogleFileToolDependencies = {},
): Promise<ToolExecutionResult> => {
  const args = SearchSchema.parse(input)
  const drive = await driveAccess(context, dependencies)
  const found = await callGoogle(context, drive.scope, () => searchDriveFiles(drive.fetchImpl, drive.token, args))
  return {
    inputSummary: [args.text, args.name, args.kind].filter(Boolean).join(' ') || 'recent files',
    // At most 25 files a page keeps one result small; the next page is asked for with its token.
    outputPreview: JSON.stringify({
      files: found.files,
      ...(found.nextPageToken ? { nextPageToken: found.nextPageToken } : {}),
      ...(found.incomplete ? { note: 'Google searched only part of the shared drives; narrow the search to be sure.' } : {}),
      ...(found.files.length === 0 ? { note: 'No file matched. Try other words, or ask the person for the file’s link.' } : {}),
    }),
    toolName: 'google_drive_search',
  }
}

export const runGoogleDriveFileInfoTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  dependencies: GoogleFileToolDependencies = {},
): Promise<ToolExecutionResult> => {
  const args = FileSchema.parse(input)
  const fileId = fileIdFrom(args.file, 'Drive file')
  const drive = await driveAccess(context, dependencies)
  const file = await callGoogle(context, drive.scope, () => getDriveFile(drive.fetchImpl, drive.token, fileId))
  return {
    inputSummary: `file=${fileId}`,
    outputPreview: JSON.stringify(file),
    toolName: 'google_drive_file_info',
  }
}

/**
 * A file's text, one range at a time, through the one document reader
 * `attachment_read` and the OneDrive and SharePoint reads share
 * (`readDocumentBytesAsText`). A Google file is exported by Drive as text or
 * CSV; an uploaded PDF, Office or text file is read from its bytes. Nothing is
 * stored, and a file over the direct-read limit is refused before a byte moves.
 */
export const runGoogleDriveFileReadTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  dependencies: GoogleFileToolDependencies = {},
): Promise<ToolExecutionResult> => {
  const args = ReadSchema.parse(input)
  const range = parseAttachmentTextRange(args)
  const fileId = fileIdFrom(args.file, 'Drive file')
  const drive = await driveAccess(context, dependencies)
  const file = await callGoogle(context, drive.scope, () => getDriveFile(drive.fetchImpl, drive.token, fileId))
  const metadata = [`fileId=${file.id}`, `name=${file.name}`, `mime=${file.mimeType}`,
    `sizeBytes=${file.sizeBytes ?? 'unknown'}`]
  const answer = (lines: string[]): ToolExecutionResult => ({
    inputSummary: `file=${fileId}`, outputPreview: [...metadata, ...lines].join('\n'), toolName: 'google_drive_file_read',
  })
  const exportMime = textExportMime(file.mimeType)
  if (exportMime) {
    const exported = await callGoogle(context, drive.scope, () => exportDriveFileText(drive.fetchImpl, drive.token,
      { exportMime, fileId, maxBytes: DIRECT_DOCUMENT_READ_MAX_BYTES }))
    const lines = await readDocumentBytesAsText(context, { bytes: exported.bytes, filename: file.name,
      mime: exportMime }, range)
    return answer([
      ...(exportMime === 'text/csv' ? ['content is the first tab, as CSV; use google_sheets_read for the others'] : []),
      ...lines,
      ...(exported.truncated ? [`(only the first ${DIRECT_DOCUMENT_READ_MAX_BYTES} bytes can be read here)`] : []),
    ])
  }
  if (isGoogleNativeFile(file.mimeType)) return answer(['content=(a Google file with no text to read)'])
  if (documentReadKind(file.name, file.mimeType) === 'binary') return answer(['content=(binary file; metadata only)'])
  if (file.sizeBytes !== undefined && file.sizeBytes > DIRECT_DOCUMENT_READ_MAX_BYTES) {
    return answer([`content=(larger than ${DIRECT_DOCUMENT_READ_MAX_BYTES} bytes; open it in Google Drive)`])
  }
  const downloaded = await callGoogle(context, drive.scope, () => downloadDriveFile(drive.fetchImpl, drive.token,
    { fileId, maxBytes: DIRECT_DOCUMENT_READ_MAX_BYTES, overflow: 'refuse' }))
  return answer(await readDocumentBytesAsText(context, { bytes: downloaded.bytes, filename: file.name,
    mime: file.mimeType }, range))
}

const FETCHED_FILE_MAX_MIB = `${FETCHED_FILE_MAX_BYTES / (1024 * 1024)} MiB`

/**
 * Keep an uploaded Drive file as the owner's pending upload, through the one
 * `FileService`, so `send_message` can attach it and `attachment_read` can
 * read it again later. Name and type are Drive's, never the model's,
 * and a file over the fetched-file bound is refused rather than cut.
 */
export const runGoogleDriveFileSaveTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  dependencies: GoogleFileToolDependencies = {},
): Promise<ToolExecutionResult> => {
  const args = FileSchema.parse(input)
  const fileId = fileIdFrom(args.file, 'Drive file')
  const drive = await driveAccess(context, dependencies)
  const file = await callGoogle(context, drive.scope, () => getDriveFile(drive.fetchImpl, drive.token, fileId))
  if (isGoogleNativeFile(file.mimeType)) {
    throw new Error(`${file.name} is a Google file, not an uploaded one. Read it with google_drive_file_read`
      + `${textExportMime(file.mimeType) ? '' : ' — though this kind of Google file has no text to read'}.`)
  }
  if (!file.canDownload) {
    throw new Error(`The owner of ${file.name} does not allow it to be downloaded, so nothing was saved.`)
  }
  const tooLarge = new Error(`${file.name} is larger than ${FETCHED_FILE_MAX_MIB}; a file saved from Drive may be `
    + `at most ${FETCHED_FILE_MAX_BYTES} bytes, so nothing was saved. Ask the person to download it themselves.`)
  if (file.sizeBytes !== undefined && file.sizeBytes > FETCHED_FILE_MAX_BYTES) throw tooLarge
  const { bytes } = await callGoogle(context, drive.scope, async () => {
    try {
      return await downloadDriveFile(drive.fetchImpl, drive.token, {
        fileId, maxBytes: FETCHED_FILE_MAX_BYTES, overflow: 'refuse',
      })
    } catch (error) {
      if (error instanceof GoogleResponseTooLargeError) throw tooLarge
      throw error
    }
  })
  const { attachment } = await fileServiceFor(context.prisma).store({
    attribution: attributionFromActorContext(context.actorContext),
    body: Readable.from(bytes),
    filename: file.name,
    mime: file.mimeType || 'application/octet-stream',
    organizationId: context.channel.organizationId,
    uploaderId: drive.scope.ownerUserId,
  })
  return {
    connectorUsage: {
      calls: 1,
      connectorType: 'storage',
      metadata: { attachmentId: attachment.id, source: 'worker.google_drive_file_save' },
      operation: 'upload',
      target: 'attachment',
      unitType: 'bytes',
      units: Number(attachment.sizeBytes),
    },
    inputSummary: `file=${fileId}`,
    outputPreview: [
      `Saved ${attachment.filename} (${attachment.mime}, ${attachment.sizeBytes} bytes) from Google Drive.`,
      `attachment id=${attachment.id} — read it with attachment_read, or send it with send_message attachmentIds.`,
    ].join('\n'),
    toolName: 'google_drive_file_save',
  }
}
