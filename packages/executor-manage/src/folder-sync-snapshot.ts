import { createHash } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'
import { readKnowledgeChangeCursors, readKnowledgeChangeFloor } from '@nessie/knowledge'
import {
  FOLDER_SYNC_SNAPSHOT_PAGE_SIZE,
  type FolderSyncSnapshotRequest,
  type FolderSyncSnapshotResponse,
  type SyncPage,
} from '@nessie/schemas'

import { admitFolderSyncRequest, signedPayloadOf, type FolderSyncDeps } from './folder-sync-authority.js'
import { folderSyncError } from './folder-sync-errors.js'
import {
  describePage,
  effectiveIncludeSensitive,
  listMirroredSpaces,
  mirroredPageWhere,
  readMirroredPages,
  type FolderSyncProjectionDeps,
} from './folder-sync-projection.js'

/**
 * `POST /api/executor-daemon/sync/snapshot`: every page the mirror holds, as
 * the owner, paged in (space id, page id) order.
 *
 * The journal cursors are read **before** the first page lists anything, and
 * every later page answers the same ones, so pulling changes from them replays
 * whatever happened while the snapshot was paged. The paging cursor carries
 * them, with a digest of the mirrored space set: when the spaces change
 * between pages, or a carried cursor falls below the retention floor, the
 * snapshot is refused with `EXECUTOR_FOLDER_SYNC_CURSOR_EXPIRED` and starts
 * again. The paging cursor grants nothing: every page re-admits the request
 * and re-derives the spaces through the owner's live viewer.
 */

export type FolderSyncReadDeps = FolderSyncDeps & FolderSyncProjectionDeps

/** A snapshot is restarted, not resumed, after this long. */
const SNAPSHOT_CURSOR_MAX_AGE_MS = 6 * 60 * 60 * 1000

type SnapshotPosition = {
  /** The cursors read before the first page, per space, in space-id order. */
  seqs: bigint[]
  spaceIndex: number
  afterPageId: string | null
  startedAt: number
  spacesDigest: string
}

const spacesDigestOf = (spaceIds: readonly string[]): string =>
  createHash('sha256').update(spaceIds.join(',')).digest('base64url').slice(0, 16)

const encodePosition = (position: SnapshotPosition): string => Buffer.from(JSON.stringify({
  v: 1,
  h: position.spacesDigest,
  s: position.seqs.map((seq) => seq.toString(36)).join('.'),
  i: position.spaceIndex,
  a: position.afterPageId,
  t: position.startedAt,
})).toString('base64url')

const expired = () => folderSyncError('CURSOR_EXPIRED', 'Start the snapshot again.')

const decodePosition = (cursor: string): SnapshotPosition => {
  try {
    const value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as Record<string, unknown>
    if (value.v !== 1 || typeof value.h !== 'string' || typeof value.s !== 'string'
      || typeof value.i !== 'number' || typeof value.t !== 'number'
      || !(value.a === null || typeof value.a === 'string')) throw expired()
    return {
      spacesDigest: value.h,
      seqs: value.s === '' ? [] : value.s.split('.').map((part) => {
        if (!/^[0-9a-z]+$/.test(part)) throw expired()
        return [...part].reduce((sum, digit) => sum * 36n + BigInt(parseInt(digit, 36)), 0n)
      }),
      spaceIndex: value.i,
      afterPageId: value.a,
      startedAt: value.t,
    }
  } catch {
    throw expired()
  }
}

export const snapshotFolderSync = async (
  prisma: PrismaClient,
  deps: FolderSyncReadDeps,
  body: FolderSyncSnapshotRequest,
  now = new Date(),
): Promise<FolderSyncSnapshotResponse> => {
  const admission = await admitFolderSyncRequest(prisma, deps, { ...body, payload: signedPayloadOf(body) }, 'read', now)
  const organizationId = admission.executor.organizationId
  const includeSensitive = await effectiveIncludeSensitive(prisma, admission.sync)
  const mirrored = await listMirroredSpaces(prisma, {
    organizationId, ownerUserId: admission.sync.ownerUserId, viewer: admission.viewer, includeSensitive,
  })
  const spaceIds = [...mirrored.spaces.keys()]
  const spacesDigest = spacesDigestOf(spaceIds)
  let position: SnapshotPosition
  if (body.cursor === null) {
    const cursors = await readKnowledgeChangeCursors(prisma, { organizationId, spaceIds })
    position = {
      seqs: spaceIds.map((id) => cursors[id] ?? 0n), spaceIndex: 0, afterPageId: null,
      startedAt: now.getTime(), spacesDigest,
    }
  } else {
    position = decodePosition(body.cursor)
    const floor = await readKnowledgeChangeFloor(prisma)
    if (position.spacesDigest !== spacesDigest || position.seqs.length !== spaceIds.length
      || position.spaceIndex < 0 || position.spaceIndex > spaceIds.length
      || now.getTime() - position.startedAt > SNAPSHOT_CURSOR_MAX_AGE_MS
      || position.seqs.some((seq) => seq < floor)) throw expired()
  }

  const pages: SyncPage[] = []
  let spaceIndex = position.spaceIndex
  let after = position.afterPageId
  let nextCursor: string | null = null
  while (spaceIndex < spaceIds.length) {
    const spaceId = spaceIds[spaceIndex]!
    const budget = FOLDER_SYNC_SNAPSHOT_PAGE_SIZE - pages.length
    const read = await readMirroredPages(prisma, deps, {
      viewer: admission.viewer,
      where: {
        organizationId, ...mirroredPageWhere([spaceId], mirrored.includeSensitive),
        ...(after ? { id: { gt: after } } : {}),
      },
      orderBy: { id: 'asc' },
      take: budget,
    })
    const space = mirrored.spaces.get(spaceId)!
    for (const page of read.pages) pages.push(await describePage(prisma, deps, page, space))
    if (read.rows === budget) {
      // The budget is spent; this space may hold more after the last row read.
      nextCursor = encodePosition({ ...position, spaceIndex, afterPageId: read.lastId })
      break
    }
    spaceIndex += 1
    after = null
  }
  return {
    spaces: mirrored.syncSpaces,
    excludedSpaces: mirrored.excluded,
    pages,
    cursors: Object.fromEntries(spaceIds.map((id, index) => [id, position.seqs[index]!.toString()])),
    nextCursor,
  }
}
