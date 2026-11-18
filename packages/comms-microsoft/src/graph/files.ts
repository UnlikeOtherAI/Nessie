import { graphJson, MICROSOFT_GRAPH_BASE, odataString, type FetchLike } from '../http.js'
import { isRecord, readArray, readNumber, readString } from './values.js'

/**
 * OneDrive and SharePoint files through Graph, as the signed-in person. A
 * drive item is addressed in the person's own OneDrive (`/me/drive`) unless a
 * `driveId` names a SharePoint document library.
 */

export type DriveItemSummary = {
  id: string
  driveId: string | null
  name: string
  kind: 'file' | 'folder'
  mimeType: string | null
  sizeBytes: number | null
  modifiedAt: string | null
  webUrl: string | null
}

export type SharePointSiteSummary = { id: string; name: string; webUrl: string | null; description: string | null }
export type DocumentLibrarySummary = { id: string; name: string; webUrl: string | null; description: string | null }

export type DriveItemRef = { driveId?: string; itemId: string }

const ITEM_SELECT = 'id,name,size,file,folder,webUrl,lastModifiedDateTime,parentReference'

export const driveItemPath = (ref: DriveItemRef): string =>
  ref.driveId
    ? `${MICROSOFT_GRAPH_BASE}/drives/${encodeURIComponent(ref.driveId)}/items/${encodeURIComponent(ref.itemId)}`
    : `${MICROSOFT_GRAPH_BASE}/me/drive/items/${encodeURIComponent(ref.itemId)}`

const toItem = (item: Record<string, unknown>): DriveItemSummary => ({
  id: readString(item.id) ?? '',
  driveId: isRecord(item.parentReference) ? readString(item.parentReference.driveId) ?? null : null,
  name: readString(item.name) ?? '',
  kind: isRecord(item.folder) ? 'folder' : 'file',
  mimeType: isRecord(item.file) ? readString(item.file.mimeType) ?? null : null,
  sizeBytes: readNumber(item.size) ?? null,
  modifiedAt: readString(item.lastModifiedDateTime) ?? null,
  webUrl: readString(item.webUrl) ?? null,
})

const items = (body: unknown): DriveItemSummary[] =>
  readArray(isRecord(body) ? body.value : undefined).filter(isRecord).map(toItem)

export const searchOneDrive = async (
  fetchImpl: FetchLike,
  accessToken: string,
  input: { query: string; top: number },
): Promise<DriveItemSummary[]> => {
  const { body } = await graphJson(fetchImpl, 'drive.search', accessToken,
    `${MICROSOFT_GRAPH_BASE}/me/drive/root/search(q=${odataString(input.query)})`
      + `?$top=${input.top}&$select=${ITEM_SELECT}`)
  return items(body)
}

/** A folder's children: the drive's root when no folder is named. */
export const listDriveFolder = async (
  fetchImpl: FetchLike,
  accessToken: string,
  input: { driveId?: string; folderId?: string; top: number },
): Promise<DriveItemSummary[]> => {
  const drive = input.driveId
    ? `${MICROSOFT_GRAPH_BASE}/drives/${encodeURIComponent(input.driveId)}`
    : `${MICROSOFT_GRAPH_BASE}/me/drive`
  const folder = input.folderId ? `/items/${encodeURIComponent(input.folderId)}` : '/root'
  const { body } = await graphJson(fetchImpl, 'drive.children', accessToken,
    `${drive}${folder}/children?$top=${input.top}&$select=${ITEM_SELECT}`)
  return items(body)
}

/** The item and its short-lived pre-authenticated download address, when it is a file. */
export const readDriveItem = async (
  fetchImpl: FetchLike,
  accessToken: string,
  ref: DriveItemRef,
): Promise<DriveItemSummary & { downloadUrl: string | null }> => {
  // No $select: the download annotation comes with the item's default shape.
  const { body } = await graphJson(fetchImpl, 'drive.item', accessToken, driveItemPath(ref))
  const item = isRecord(body) ? body : {}
  return { ...toItem(item), downloadUrl: readString(item['@microsoft.graph.downloadUrl']) ?? null }
}

/**
 * The file's bytes. The pre-authenticated address carries its own short-lived
 * authority, so no bearer token is sent to the download host; the transport
 * refuses a body over `maxBytes`.
 */
export const downloadDriveItem = async (
  fetchImpl: FetchLike,
  downloadUrl: string,
  maxBytes: number,
): Promise<Uint8Array> => {
  const url = new URL(downloadUrl)
  if (url.protocol !== 'https:') throw new Error('[comms-microsoft] Graph returned an unsafe download address')
  const response = await fetchImpl(url.toString(), { method: 'GET' })
  if (!response.ok) throw new Error(`[comms-microsoft] file download answered ${response.status}`)
  if (!response.bytes) throw new Error('[comms-microsoft] this transport cannot download files')
  return response.bytes(maxBytes)
}

export const searchSharePointSites = async (
  fetchImpl: FetchLike,
  accessToken: string,
  input: { query: string; top: number },
): Promise<SharePointSiteSummary[]> => {
  const query = new URLSearchParams({ search: input.query, $top: String(input.top) })
  const { body } = await graphJson(fetchImpl, 'sites.search', accessToken,
    `${MICROSOFT_GRAPH_BASE}/sites?${query.toString()}`)
  return readArray(isRecord(body) ? body.value : undefined).filter(isRecord).map((site) => ({
    id: readString(site.id) ?? '',
    name: readString(site.displayName) ?? readString(site.name) ?? '',
    webUrl: readString(site.webUrl) ?? null,
    description: readString(site.description) ?? null,
  }))
}

export const listSiteLibraries = async (
  fetchImpl: FetchLike,
  accessToken: string,
  siteId: string,
): Promise<DocumentLibrarySummary[]> => {
  const { body } = await graphJson(fetchImpl, 'sites.drives', accessToken,
    `${MICROSOFT_GRAPH_BASE}/sites/${encodeURIComponent(siteId)}/drives?$select=id,name,webUrl,description`)
  return readArray(isRecord(body) ? body.value : undefined).filter(isRecord).map((drive) => ({
    id: readString(drive.id) ?? '',
    name: readString(drive.name) ?? '',
    webUrl: readString(drive.webUrl) ?? null,
    description: readString(drive.description) ?? null,
  }))
}
