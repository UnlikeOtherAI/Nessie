import {
  downloadDriveItem,
  listDriveFolder,
  listSiteLibraries,
  readDriveItem,
  searchOneDrive,
  searchSharePointSites,
  type DriveItemRef,
  type FetchLike,
} from '@nessie/comms-microsoft'
import { DIRECT_DOCUMENT_READ_MAX_BYTES, type MicrosoftCapabilityId } from '@nessie/schemas'
import { z } from 'zod'

import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { parseAttachmentTextRange } from './attachment-text.js'
import { documentReadKind, readDocumentBytesAsText } from './document-bytes-text.js'
import {
  graphTransport, microsoftCredentialFor, recordMicrosoftRead, withGraph, type GraphDependencies,
} from './microsoft-access.js'

/**
 * OneDrive and SharePoint files on the requesting person's Microsoft
 * connection. A file is read as bounded text through the shared document
 * readers and never stored; a file larger than the direct-read limit is
 * refused before a byte is downloaded.
 */

const id = z.string().min(1).max(512)
const top = (max: number) => z.number().int().min(1).max(max).optional()
const query = z.string().trim().min(1).max(300)
const offset = z.number().int().nonnegative().optional()
const limit = z.number().int().positive().max(12_000).optional()

const SearchSchema = z.object({ query, maxResults: top(50) }).strict()
const OneDriveListSchema = z.object({ folderId: id.optional(), maxResults: top(200) }).strict()
const OneDriveReadSchema = z.object({ itemId: id, offset, limit }).strict()
const SiteLibrariesSchema = z.object({ siteId: id }).strict()
const LibraryListSchema = z.object({ driveId: id, folderId: id.optional(), maxResults: top(200) }).strict()
const LibraryReadSchema = z.object({ driveId: id, itemId: id, offset, limit }).strict()

export const runOneDriveSearchTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  dependencies: GraphDependencies = {},
): Promise<ToolExecutionResult> => {
  const graph = graphTransport(dependencies)
  const args = SearchSchema.parse(input)
  const credential = await microsoftCredentialFor(context, 'onedrive.read')
  recordMicrosoftRead(context, credential.ownerUserId)
  const items = await withGraph(context, credential, () =>
    searchOneDrive(graph, credential.accessToken, { query: args.query, top: args.maxResults ?? 20 }))
  return { inputSummary: args.query, outputPreview: JSON.stringify(items), toolName: 'onedrive_search' }
}

export const runOneDriveListTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  dependencies: GraphDependencies = {},
): Promise<ToolExecutionResult> => {
  const graph = graphTransport(dependencies)
  const args = OneDriveListSchema.parse(input)
  const credential = await microsoftCredentialFor(context, 'onedrive.read')
  recordMicrosoftRead(context, credential.ownerUserId)
  const items = await withGraph(context, credential, () => listDriveFolder(graph, credential.accessToken,
    { ...(args.folderId ? { folderId: args.folderId } : {}), top: args.maxResults ?? 50 }))
  return { inputSummary: args.folderId ?? 'root', outputPreview: JSON.stringify(items), toolName: 'onedrive_list' }
}

/** Metadata first: a folder, an oversized file or one with no download address is refused before any bytes move. */
const readDriveFileText = async (
  context: BuiltinToolRuntimeContext,
  graph: FetchLike,
  capabilityId: MicrosoftCapabilityId,
  ref: DriveItemRef,
  range: { offset?: number; limit?: number },
  toolName: string,
): Promise<ToolExecutionResult> => {
  const textRange = parseAttachmentTextRange(range)
  const credential = await microsoftCredentialFor(context, capabilityId)
  recordMicrosoftRead(context, credential.ownerUserId)
  const item = await withGraph(context, credential, () => readDriveItem(graph, credential.accessToken, ref))
  const metadata = [`itemId=${item.id}`, `name=${item.name}`, `mime=${item.mimeType ?? 'unknown'}`,
    `sizeBytes=${item.sizeBytes ?? 'unknown'}`]
  const answer = (lines: string[]): ToolExecutionResult => ({
    inputSummary: `itemId=${ref.itemId}`, outputPreview: [...metadata, ...lines].join('\n'), toolName,
  })
  if (item.kind === 'folder') return answer(['content=(a folder; list it instead)'])
  const mime = item.mimeType ?? 'application/octet-stream'
  if (documentReadKind(item.name, mime) === 'binary') return answer(['content=(binary file; metadata only)'])
  if (item.sizeBytes !== null && item.sizeBytes > DIRECT_DOCUMENT_READ_MAX_BYTES) {
    return answer([`content=(larger than ${DIRECT_DOCUMENT_READ_MAX_BYTES} bytes; open it in Microsoft 365)`])
  }
  const downloadUrl = item.downloadUrl
  if (!downloadUrl) return answer(['content=(Microsoft offered no download for this file)'])
  const bytes = await withGraph(context, credential, () =>
    downloadDriveItem(graph, downloadUrl, DIRECT_DOCUMENT_READ_MAX_BYTES))
  return answer(await readDocumentBytesAsText(context, { bytes: Buffer.from(bytes), filename: item.name, mime },
    textRange))
}

export const runOneDriveFileReadTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  dependencies: GraphDependencies = {},
): Promise<ToolExecutionResult> => {
  const graph = graphTransport(dependencies)
  const args = OneDriveReadSchema.parse(input)
  return readDriveFileText(context, graph, 'onedrive.read', { itemId: args.itemId }, args, 'onedrive_file_read')
}

export const runSharePointSitesSearchTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  dependencies: GraphDependencies = {},
): Promise<ToolExecutionResult> => {
  const graph = graphTransport(dependencies)
  const args = SearchSchema.parse(input)
  const credential = await microsoftCredentialFor(context, 'sharepoint.read')
  recordMicrosoftRead(context, credential.ownerUserId)
  const sites = await withGraph(context, credential, () =>
    searchSharePointSites(graph, credential.accessToken, { query: args.query, top: args.maxResults ?? 20 }))
  return { inputSummary: args.query, outputPreview: JSON.stringify(sites), toolName: 'sharepoint_sites_search' }
}

export const runSharePointLibrariesListTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  dependencies: GraphDependencies = {},
): Promise<ToolExecutionResult> => {
  const graph = graphTransport(dependencies)
  const args = SiteLibrariesSchema.parse(input)
  const credential = await microsoftCredentialFor(context, 'sharepoint.read')
  recordMicrosoftRead(context, credential.ownerUserId)
  const libraries = await withGraph(context, credential, () =>
    listSiteLibraries(graph, credential.accessToken, args.siteId))
  return { inputSummary: `siteId=${args.siteId}`, outputPreview: JSON.stringify(libraries),
    toolName: 'sharepoint_libraries_list' }
}

export const runSharePointLibraryListTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  dependencies: GraphDependencies = {},
): Promise<ToolExecutionResult> => {
  const graph = graphTransport(dependencies)
  const args = LibraryListSchema.parse(input)
  const credential = await microsoftCredentialFor(context, 'sharepoint.read')
  recordMicrosoftRead(context, credential.ownerUserId)
  const items = await withGraph(context, credential, () => listDriveFolder(graph, credential.accessToken, {
    driveId: args.driveId, ...(args.folderId ? { folderId: args.folderId } : {}), top: args.maxResults ?? 50,
  }))
  return { inputSummary: `driveId=${args.driveId}`, outputPreview: JSON.stringify(items),
    toolName: 'sharepoint_library_list' }
}

export const runSharePointFileReadTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  dependencies: GraphDependencies = {},
): Promise<ToolExecutionResult> => {
  const graph = graphTransport(dependencies)
  const args = LibraryReadSchema.parse(input)
  return readDriveFileText(context, graph, 'sharepoint.read', { driveId: args.driveId, itemId: args.itemId }, args,
    'sharepoint_file_read')
}
