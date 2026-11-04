import type { ExecutorFolderSync, PrismaClient } from '@prisma/client'
import {
  KNOWLEDGE_CHANGE_CHANNEL,
  knowledgeChangeCursorExpired,
  knowledgeChangeToJournalRow,
  parseKnowledgeChangeNotification,
  readKnowledgeChangeFloor,
  readKnowledgeChanges,
  type SpaceViewer,
} from '@nessie/knowledge'
import type { PgListener } from '@nessie/runtime'
import {
  FOLDER_SYNC_CHANGES_PAGE_SIZE,
  FOLDER_SYNC_SPACE_JOURNAL_KINDS,
  FOLDER_SYNC_TIMING,
  type FolderSyncChangesRequest,
  type FolderSyncChangesResponse,
  type JournalRow,
  type SyncPage,
} from '@nessie/schemas'

import {
  admitFolderSyncRequest, assertFolderSyncStatusAdmits, prepareFolderSyncAuthority, signedPayloadOf,
} from './folder-sync-authority.js'
import { folderSyncError } from './folder-sync-errors.js'
import {
  describePage,
  effectiveIncludeSensitive,
  listMirroredSpaces,
  mirroredPageWhere,
  readMirroredPages,
  type MirroredSpaces,
} from './folder-sync-projection.js'
import type { FolderSyncReadDeps } from './folder-sync-snapshot.js'

/**
 * `POST /api/executor-daemon/sync/changes`: journal rows after the daemon's
 * per-space cursors, and the current truth of every page they name — in
 * `pages` (readable now, as the owner) or in `gonePageIds` (archived, moved
 * out of reach, or access lost). A space added to or gone from the mirror,
 * or a space-wide row, sets `spacesChanged`; a cursor below the retention
 * floor comes back in `cursorExpired`. Both send the daemon to a snapshot.
 *
 * With `wait`, an empty answer long-polls up to 25 s: it wakes on the
 * journal's `nessie_knowledge_change` notification for one of the mirrored
 * spaces, on a listener reconnect, or on a bounded fallback poll, and reads
 * once more. A missed notification only costs latency.
 */

export type FolderSyncChangesDeps = FolderSyncReadDeps & {
  /** This replica's shared LISTEN connection; absent, the wait polls. */
  listener?: PgListener
  /** How often the wait re-reads without a notification. */
  fallbackPollMs?: number
}

const SPACE_WIDE: ReadonlySet<string> = new Set(FOLDER_SYNC_SPACE_JOURNAL_KINDS)
const FALLBACK_POLL_MS = 5_000

const readChanges = async (
  prisma: PrismaClient,
  deps: FolderSyncReadDeps,
  input: { organizationId: string; viewer: Parameters<typeof readMirroredPages>[2]['viewer']; mirrored: MirroredSpaces
    cursors: FolderSyncChangesRequest['cursors'] },
): Promise<FolderSyncChangesResponse> => {
  const { organizationId, mirrored } = input
  const mirroredIds = [...mirrored.spaces.keys()]
  const requested = Object.keys(input.cursors).sort()
  let spacesChanged = requested.some((id) => !mirrored.spaces.has(id))
    || mirroredIds.some((id) => !(id in input.cursors))
  const floor = await readKnowledgeChangeFloor(prisma)
  const rows: JournalRow[] = []
  const cursors: Record<string, string> = {}
  const cursorExpired: string[] = []
  let hasMore = false
  for (const spaceId of requested) {
    if (!mirrored.spaces.has(spaceId)) continue
    const after = BigInt(input.cursors[spaceId]!)
    cursors[spaceId] = after.toString()
    if (knowledgeChangeCursorExpired(after, floor)) {
      cursorExpired.push(spaceId)
      continue
    }
    const remaining = FOLDER_SYNC_CHANGES_PAGE_SIZE - rows.length
    if (remaining <= 0) {
      hasMore = true
      continue
    }
    const page = await readKnowledgeChanges(prisma, { organizationId, spaceId, afterSeq: after, limit: remaining })
    if (page.cursorExpired) {
      cursorExpired.push(spaceId)
      continue
    }
    for (const row of page.rows) {
      rows.push(knowledgeChangeToJournalRow(row))
      if (SPACE_WIDE.has(row.kind)) spacesChanged = true
    }
    if (page.rows.length > 0) cursors[spaceId] = page.rows.at(-1)!.seq.toString()
    hasMore ||= page.hasMore
  }
  const named = [...new Set(rows.map((row) => row.pageId).filter((id): id is string => id !== null))]
  const pages: SyncPage[] = []
  if (named.length > 0 && mirroredIds.length > 0) {
    const readable = await readMirroredPages(prisma, deps, {
      viewer: input.viewer,
      where: { organizationId, id: { in: named }, ...mirroredPageWhere(mirroredIds, mirrored.includeSensitive) },
    })
    for (const page of readable.pages) {
      pages.push(await describePage(prisma, deps, page, mirrored.spaces.get(page.record.spaceId)!))
    }
  }
  const present = new Set(pages.map((page) => page.id))
  return {
    // A row about a page the owner cannot read now (a restricted or
    // agent-private page in a mirrored space, a version they may not see)
    // names it by id only: its title and place stay out, as in the Finder.
    changes: rows.map((row) => (row.pageId === null || present.has(row.pageId)
      ? row
      : { ...row, title: null, parentPageId: null })),
    pages,
    gonePageIds: named.filter((id) => !present.has(id)),
    cursors,
    hasMore,
    spacesChanged,
    cursorExpired,
  }
}

/** True once any mirrored space has a row after its cursor. */
const anyNewer = async (
  prisma: PrismaClient, organizationId: string, cursors: Record<string, string>,
): Promise<boolean> => {
  const clauses = Object.entries(cursors).map(([spaceId, seq]) => ({ spaceId, seq: { gt: BigInt(seq) } }))
  if (clauses.length === 0) return false
  return (await prisma.knowledgeChangeJournal.findFirst({
    where: { organizationId, OR: clauses }, select: { seq: true },
  })) !== null
}

/**
 * Resolves on the first of: a notification for one of `spaceIds`, a listener
 * reconnect, a fallback poll that finds a newer row or finds `stopped` true,
 * the deadline, or abort.
 */
export const waitForKnowledgeChange = (
  prisma: PrismaClient,
  input: {
    organizationId: string
    cursors: Record<string, string>
    listener?: PgListener
    timeoutMs: number
    fallbackPollMs: number
    signal?: AbortSignal
    /** Asked at every fallback poll: the wait is no longer worth finishing. */
    stopped?: () => Promise<boolean>
  },
): Promise<void> => new Promise((resolve) => {
  const spaceIds = new Set(Object.keys(input.cursors))
  let settled = false
  let unsubscribe: (() => void) | null = null
  let poll: ReturnType<typeof setInterval> | null = null
  let deadline: ReturnType<typeof setTimeout> | null = null
  const finish = () => {
    if (settled) return
    settled = true
    unsubscribe?.()
    if (poll) clearInterval(poll)
    if (deadline) clearTimeout(deadline)
    input.signal?.removeEventListener('abort', finish)
    resolve()
  }
  if (input.signal?.aborted) return finish()
  input.signal?.addEventListener('abort', finish, { once: true })
  unsubscribe = input.listener?.subscribe(KNOWLEDGE_CHANGE_CHANNEL, (payload) => {
    const notification = parseKnowledgeChangeNotification(payload)
    if (notification?.organizationId === input.organizationId && spaceIds.has(notification.spaceId)) finish()
  }, { onReconnect: finish }) ?? null
  deadline = setTimeout(finish, input.timeoutMs)
  let checking = false
  poll = setInterval(() => {
    if (checking || settled) return
    checking = true
    void anyNewer(prisma, input.organizationId, input.cursors)
      .then(async (newer) => newer || (await input.stopped?.()) === true)
      .then((wake) => { if (wake) finish() }, () => undefined)
      .finally(() => { checking = false })
  }, input.fallbackPollMs)
})

export const pullFolderSyncChanges = async (
  prisma: PrismaClient,
  deps: FolderSyncChangesDeps,
  body: FolderSyncChangesRequest,
  options: { now?: Date; signal?: AbortSignal } = {},
): Promise<FolderSyncChangesResponse> => {
  const admission = await admitFolderSyncRequest(prisma, deps, { ...body, payload: signedPayloadOf(body) }, options.now)
  const organizationId = admission.executor.organizationId
  const read = async (sync: ExecutorFolderSync, viewer: SpaceViewer) => readChanges(prisma, deps, {
    organizationId,
    viewer,
    mirrored: await listMirroredSpaces(prisma, {
      organizationId, ownerUserId: sync.ownerUserId, viewer,
      includeSensitive: await effectiveIncludeSensitive(prisma, sync),
    }),
    cursors: body.cursors,
  })
  const first = await read(admission.sync, admission.viewer)
  const quiet = first.changes.length === 0 && !first.spacesChanged && first.cursorExpired.length === 0
  if (!body.wait || !quiet) return first
  // A pause or turn-off makes no journal row, so the wait looks for it itself:
  // an idle daemon learns within one fallback poll, not at its next write.
  const row = () => prisma.executorFolderSync.findUnique({ where: { executorId: admission.executor.id } })
  await waitForKnowledgeChange(prisma, {
    organizationId,
    cursors: first.cursors,
    ...(deps.listener ? { listener: deps.listener } : {}),
    timeoutMs: FOLDER_SYNC_TIMING.longPollMs,
    fallbackPollMs: deps.fallbackPollMs ?? FALLBACK_POLL_MS,
    ...(options.signal ? { signal: options.signal } : {}),
    stopped: async () => (await row())?.status !== 'live',
  })
  // Up to 25 s passed: the answer is read as the owner may read now — the
  // row's status, the live authority, the spaces and sensitive setting anew.
  const sync = await row()
  if (!sync) throw folderSyncError('NOT_REQUESTED', 'Turn sync on for this computer first.')
  assertFolderSyncStatusAdmits(sync)
  const { viewer } = await prepareFolderSyncAuthority(prisma, deps, admission.executor, sync)
  return read(sync, viewer)
}
