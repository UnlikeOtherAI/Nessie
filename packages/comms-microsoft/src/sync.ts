import type {
  ConnectorConnectionContext,
  NormalizedEvent,
  SyncCheckpoint,
  SyncResult,
} from '@nessie/comms-connect'

import type { MicrosoftGraphClient } from './client.js'
import { nowMs, resolvePageSize, type MicrosoftConnectorDeps } from './config.js'
import { MicrosoftDeltaCursorExpiredError } from './errors.js'
import { normalizeMicrosoftDeletion, normalizeMicrosoftMessage } from './normalize.js'

const DEFAULT_OFF_FOLDERS = new Set(['junkemail', 'deleteditems', 'sentitems'])

type FolderCursor = { id: string; pageLink?: string; deltaLink?: string; arrivalSince?: string }
type DeltaCursor = {
  kind: 'initial' | 'incremental'
  folderIndex: number
  folders: FolderCursor[]
  arrivalSince?: string
}

const minIso = (left: string | undefined, right: string): string =>
  left === undefined || right < left ? right : left

const maxIso = (left: string | undefined, right: string): string =>
  left === undefined || right > left ? right : left

const bounds = (
  events: readonly NormalizedEvent[],
  checkpoint: SyncCheckpoint,
): Pick<SyncCheckpoint, 'oldestImportedAt' | 'newestImportedAt'> => {
  let oldest = checkpoint.oldestImportedAt
  let newest = checkpoint.newestImportedAt
  for (const event of events) {
    oldest = minIso(oldest, event.occurredAt)
    newest = maxIso(newest, event.occurredAt)
  }
  return { oldestImportedAt: oldest, newestImportedAt: newest }
}

const parseCursor = (raw: string | undefined): DeltaCursor | undefined => {
  if (!raw) return undefined
  try {
    const value: unknown = JSON.parse(raw)
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
    const candidate = value as Record<string, unknown>
    if (
      (candidate.kind !== 'initial' && candidate.kind !== 'incremental')
      || !Number.isInteger(candidate.folderIndex)
      || (candidate.folderIndex as number) < 0
      || !Array.isArray(candidate.folders)
    ) return undefined
    const folders = candidate.folders.flatMap((entry): FolderCursor[] => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return []
      const folder = entry as Record<string, unknown>
      if (typeof folder.id !== 'string' || folder.id.length === 0
        || (folder.arrivalSince !== undefined && (typeof folder.arrivalSince !== 'string'
          || !Number.isFinite(Date.parse(folder.arrivalSince))))) return []
      return [{
        id: folder.id,
        ...(typeof folder.pageLink === 'string' ? { pageLink: folder.pageLink } : {}),
        ...(typeof folder.deltaLink === 'string' ? { deltaLink: folder.deltaLink } : {}),
        ...(typeof folder.arrivalSince === 'string' ? { arrivalSince: folder.arrivalSince } : {}),
      }]
    })
    if (folders.length !== candidate.folders.length) return undefined
    if (candidate.arrivalSince !== undefined && (typeof candidate.arrivalSince !== 'string'
      || !Number.isFinite(Date.parse(candidate.arrivalSince)))) return undefined
    return { kind: candidate.kind, folderIndex: candidate.folderIndex as number, folders,
      ...(typeof candidate.arrivalSince === 'string' ? { arrivalSince: candidate.arrivalSince } : {}) }
  } catch {
    return undefined
  }
}

const encodeCursor = (cursor: DeltaCursor): string => JSON.stringify(cursor)

const loadFolders = async (
  client: MicrosoftGraphClient,
  accessToken: string,
): Promise<FolderCursor[]> => (await client.listAllMailFolders(accessToken)).flatMap((folder) =>
  typeof folder.id === 'string' && folder.id.length > 0 ? [{ id: folder.id }] : [])

/** At a cycle boundary, preserve every live cursor and baseline only newly discovered folders. */
const reconcileFolders = async (
  client: MicrosoftGraphClient, deps: MicrosoftConnectorDeps,
  connection: ConnectorConnectionContext, cursor: DeltaCursor,
): Promise<DeltaCursor> => {
  const arrivalSince = new Date(nowMs(deps)).toISOString()
  const discovered = await loadFolders(client, connection.credential.accessToken)
  const liveIds = new Set(discovered.map((folder) => folder.id))
  const folders = cursor.folders.filter((folder) => liveIds.has(folder.id))
  const knownIds = new Set(folders.map((folder) => folder.id))
  folders.push(...discovered.filter((folder) => !knownIds.has(folder.id))
    .map((folder) => ({ ...folder, arrivalSince })))
  return { ...cursor, folders, folderIndex: 0 }
}

const eventsFromPage = (
  tenantId: string,
  messages: readonly Parameters<typeof normalizeMicrosoftMessage>[1][],
  now: string,
  excludedFolderIds: readonly string[],
  currentFolderId: string,
): NormalizedEvent[] => messages.flatMap((message) => {
  if (message['@removed']) {
    return typeof message.id === 'string'
      ? [normalizeMicrosoftDeletion(tenantId, message.id, now)]
      : []
  }
  const folderId = message.parentFolderId ?? currentFolderId
  const automationExcluded = excludedFolderIds.includes(folderId)
  return [{ ...normalizeMicrosoftMessage(tenantId, message),
    mailFolderIds: [folderId], automationExcluded,
    mailExcludedFolderIds: automationExcluded ? [folderId] : [] }]
})

const nextPage = async (
  client: MicrosoftGraphClient,
  deps: MicrosoftConnectorDeps,
  connection: ConnectorConnectionContext,
  cursor: DeltaCursor,
  checkpoint: SyncCheckpoint,
): Promise<SyncResult> => {
  const current = cursor.folders[cursor.folderIndex]
  if (!current) throw new MicrosoftDeltaCursorExpiredError()
  const arrivalSince = current.arrivalSince ?? cursor.arrivalSince
  const page = await client.getFolderDelta(connection.credential.accessToken, {
    folderId: current.id,
    pageUrl: current.pageLink ?? current.deltaLink,
    pageSize: resolvePageSize(deps),
    arrivalSince,
  })
  if (!page) throw new MicrosoftDeltaCursorExpiredError()
  const events = eventsFromPage(
    connection.externalTenantId,
    // Graph can include read-state changes outside its receivedDateTime filter.
    // Provider receipt time, never sent time, admits a new-mail record.
    (page.value ?? []).filter((message) => !arrivalSince || message['@removed']
      || (message.receivedDateTime && Date.parse(message.receivedDateTime) >= Date.parse(arrivalSince))),
    new Date(nowMs(deps)).toISOString(),
    await client.excludedMailFolderIds(connection.credential.accessToken),
    current.id,
  )
  const folders = cursor.folders.map((folder) => ({ ...folder }))
  if (page['@odata.nextLink']) {
    folders[cursor.folderIndex] = { ...current, pageLink: page['@odata.nextLink'] }
    return {
      events,
      checkpoint: {
        ...checkpoint,
        cursor: encodeCursor({ ...cursor, folders }),
        ...bounds(events, checkpoint),
      },
      hasMore: true,
    }
  }
  if (!page['@odata.deltaLink']) {
    throw new Error('[comms-microsoft] Graph delta page carried no continuation link')
  }
  folders[cursor.folderIndex] = { ...current, pageLink: undefined, deltaLink: page['@odata.deltaLink'] }
  const nextIndex = cursor.folderIndex + 1
  if (nextIndex < folders.length) {
    return {
      events,
      checkpoint: {
        ...checkpoint,
        cursor: encodeCursor({ ...cursor, folders, folderIndex: nextIndex }),
        ...bounds(events, checkpoint),
      },
      hasMore: true,
    }
  }
  return {
    events,
    checkpoint: {
      ...checkpoint,
      cursor: encodeCursor({ ...cursor, kind: 'incremental', folders, folderIndex: 0 }),
      ...bounds(events, checkpoint),
    },
    hasMore: false,
  }
}

export const runMicrosoftInitialSync = async (
  client: MicrosoftGraphClient,
  deps: MicrosoftConnectorDeps,
  connection: ConnectorConnectionContext,
  checkpoint: SyncCheckpoint = {},
): Promise<SyncResult> => {
  const cursor = parseCursor(checkpoint.cursor)
  if (cursor?.kind === 'incremental') {
    return { events: [], checkpoint, hasMore: false }
  }
  const initial = cursor ?? {
    kind: 'initial' as const,
    folderIndex: 0,
    folders: await loadFolders(client, connection.credential.accessToken),
  }
  if (initial.folders.length === 0) {
    return {
      events: [],
      checkpoint: {
        ...checkpoint,
        cursor: encodeCursor({ kind: 'incremental', folderIndex: 0, folders: [] }),
      },
      hasMore: false,
    }
  }
  return nextPage(client, deps, connection, initial, checkpoint)
}

export const runMicrosoftIncrementalSync = async (
  client: MicrosoftGraphClient,
  deps: MicrosoftConnectorDeps,
  connection: ConnectorConnectionContext,
  checkpoint: SyncCheckpoint,
): Promise<SyncResult> => {
  // Native setup starts at a durable received-time cutoff, not a full mailbox
  // import. Graph embeds this filter in opaque continuation links. Capture it
  // before folder discovery so arrivals while that request runs are included.
  if (!checkpoint.cursor) {
    const arrivalSince = checkpoint.oldestImportedAt ?? new Date(nowMs(deps)).toISOString()
    const initial: DeltaCursor = { kind: 'initial', folderIndex: 0, arrivalSince,
      folders: await loadFolders(client, connection.credential.accessToken) }
    if (!initial.folders.length) return { events: [], hasMore: false,
      checkpoint: { ...checkpoint, cursor: encodeCursor({ ...initial, kind: 'incremental' }) } }
    return nextPage(client, deps, connection, initial, checkpoint)
  }
  let cursor = parseCursor(checkpoint.cursor)
  // An empty incremental job bootstraps through the same folder delta walk as
  // history. That walk can span many pages/folders, so keep advancing its
  // valid `initial` cursor until every folder has received a delta link.
  if (!cursor || (cursor.kind !== 'initial' && cursor.kind !== 'incremental')) {
    throw new MicrosoftDeltaCursorExpiredError()
  }
  if (cursor.kind === 'incremental' && cursor.folderIndex === 0 && !cursor.folders.some((folder) => folder.pageLink)) {
    cursor = await reconcileFolders(client, deps, connection, cursor)
  }
  if (cursor.folders.length === 0) return { events: [],
    checkpoint: { ...checkpoint, cursor: encodeCursor(cursor) }, hasMore: false }
  return nextPage(client, deps, connection, cursor, checkpoint)
}

export { DEFAULT_OFF_FOLDERS, parseCursor as decodeMicrosoftDeltaCursor }
