import { Prisma, type ExecutorFolderSync, type PrismaClient } from '@prisma/client'
import { selectedTeamIdOf } from '@nessie/db'
import {
  AuthorizedActionContextSchema,
  isAdminRole,
  FOLDER_SYNC_CONFLICT_LIST_PAGE_SIZE,
  FolderSyncComputersResponseSchema,
  FolderSyncReportSchema,
  FolderSyncStatusResponseSchema,
  type AuthorizedActionContext,
  type FolderSyncComputersResponse,
  type FolderSyncConflictResolution,
  type FolderSyncConflictRow,
  type FolderSyncHeldDeletes,
  type FolderSyncRecordStatus,
  type FolderSyncStatusResponse,
} from '@nessie/schemas'

import { executorHumanOrganizationRole } from './executor-human-authority.js'
import { executorInSelectedTeamWhere } from './executor-team-scope.js'
import { folderSyncError } from './folder-sync-errors.js'

/**
 * The person's side of folder sync, for the session-authenticated routes
 * (T7) to call: read a computer's sync, allow it (capturing the owner's live
 * authority), pause, resume, turn off, reauthorize, decide held deletes and
 * resolve conflicts.
 *
 * Only the pairing owner manages a sync and sees file names; an organisation
 * owner or admin sees the status and may turn it off. The computer must be in
 * the caller's selected team; anyone else gets `NOT_FOUND`, as for a computer
 * that does not exist. Every transition is one conditional update on the
 * status it starts from, so a stale screen answers `STATE_INVALID`.
 */

type Client = PrismaClient | Prisma.TransactionClient

type Managed = {
  executor: { id: string; organizationId: string; scopeKind: string; pairingOwnerUserId: string; label: string }
  sync: ExecutorFolderSync | null
  isOwner: boolean
  canDisable: boolean
  userId: string
}

const callerOf = (actor: AuthorizedActionContext): string | null =>
  actor.actor.actorType === 'user' ? actor.actor.actorId : actor.actionContext.effectiveUserId ?? null

const loadManaged = async (prisma: Client, actor: AuthorizedActionContext, executorId: string): Promise<Managed> => {
  const userId = callerOf(actor)
  const notFound = folderSyncError('NOT_FOUND', 'Computer not found.')
  if (!userId) throw notFound
  const executor = await prisma.executor.findFirst({
    where: {
      id: executorId, organizationId: actor.tenant.organizationId, removedAt: null,
      AND: [await executorInSelectedTeamWhere(prisma, actor.tenant)],
    },
    select: { id: true, organizationId: true, scopeKind: true, pairingOwnerUserId: true, label: true },
  })
  if (!executor) throw notFound
  const isOwner = executor.pairingOwnerUserId === userId
  const canDisable = isOwner
    || isAdminRole(await executorHumanOrganizationRole(prisma, executor.organizationId, userId, actor))
  if (!canDisable) throw notFound
  const sync = await prisma.executorFolderSync.findUnique({ where: { executorId } })
  return { executor, sync, isOwner, canDisable, userId }
}

const requireOwner = (managed: Managed): ExecutorFolderSync => {
  if (!managed.isOwner) throw folderSyncError('OWNER_ONLY', 'Only the computer\'s owner manages its sync.')
  if (!managed.sync) throw folderSyncError('STATE_INVALID', 'This computer has not asked to sync.')
  return managed.sync
}

const conflictRow = (row: {
  id: string; clientConflictId: string; kind: string; reason: string; state: string; relPath: string
  pageId: string | null; copy: Prisma.JsonValue; occurredAt: Date; createdAt: Date; resolvedAt: Date | null
  resolution: string | null
}): FolderSyncConflictRow => ({
  id: row.id, clientConflictId: row.clientConflictId,
  kind: row.kind as FolderSyncConflictRow['kind'], reason: row.reason as FolderSyncConflictRow['reason'],
  state: row.state as FolderSyncConflictRow['state'], relPath: row.relPath, pageId: row.pageId,
  copy: (row.copy ?? null) as FolderSyncConflictRow['copy'],
  occurredAt: row.occurredAt.toISOString(), createdAt: row.createdAt.toISOString(),
  resolvedAt: row.resolvedAt?.toISOString() ?? null,
  resolution: (row.resolution ?? null) as FolderSyncConflictRow['resolution'],
})

const encodeConflictCursor = (row: { createdAt: Date; id: string }): string =>
  Buffer.from(JSON.stringify([row.createdAt.toISOString(), row.id])).toString('base64url')

const decodeConflictCursor = (cursor: string): { createdAt: Date; id: string } | null => {
  try {
    const [createdAt, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as [string, string]
    const date = new Date(createdAt)
    return Number.isNaN(date.getTime()) || typeof id !== 'string' ? null : { createdAt: date, id }
  } catch {
    return null
  }
}

/** `GET /api/executors/:executorId/folder-sync`. Open and resolving rows, newest first. */
export const readFolderSyncStatus = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  executorId: string,
  query: { conflictsCursor?: string } = {},
): Promise<FolderSyncStatusResponse> => {
  const managed = await loadManaged(prisma, actor, executorId)
  const { sync } = managed
  const parsedReport = sync?.lastReport ? FolderSyncReportSchema.safeParse(sync.lastReport) : null
  const report = parsedReport?.success ? parsedReport.data : null
  let conflicts: FolderSyncStatusResponse['conflicts'] = null
  if (managed.isOwner && sync) {
    const after = query.conflictsCursor ? decodeConflictCursor(query.conflictsCursor) : null
    const rows = await prisma.executorFolderSyncConflict.findMany({
      where: {
        executorId, state: { in: ['open', 'resolving'] },
        ...(after ? {
          OR: [{ createdAt: { lt: after.createdAt } }, { createdAt: after.createdAt, id: { lt: after.id } }],
        } : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: FOLDER_SYNC_CONFLICT_LIST_PAGE_SIZE + 1,
    })
    const page = rows.slice(0, FOLDER_SYNC_CONFLICT_LIST_PAGE_SIZE)
    conflicts = {
      items: page.map(conflictRow),
      nextCursor: rows.length > page.length ? encodeConflictCursor(page.at(-1)!) : null,
    }
  }
  const { heldDeletes, ...summary } = report ?? { heldDeletes: null }
  return FolderSyncStatusResponseSchema.parse({
    executorId,
    status: managed.executor.scopeKind !== 'private' ? 'not_private' : sync ? sync.status as FolderSyncRecordStatus : 'not_requested',
    rootLabel: sync?.rootLabel ?? null,
    includeSensitive: sync?.includeSensitive ?? null,
    confirmedAt: sync?.confirmedAt?.toISOString() ?? null,
    lastReportAt: sync?.lastReportAt?.toISOString() ?? null,
    report: report ? summary as FolderSyncStatusResponse['report'] : null,
    health: sync?.healthReason
      ? { reason: sync.healthReason as NonNullable<FolderSyncStatusResponse['health']>['reason'],
        detail: sync.healthDetail?.slice(0, 500) ?? null }
      : null,
    canManage: managed.isOwner,
    canDisable: managed.canDisable,
    conflicts,
    heldDeletes: managed.isOwner ? (heldDeletes as FolderSyncHeldDeletes | null) : null,
  })
}

/** A transition from one of `from`, claimed by the row's `updatedAt`; STATE_INVALID otherwise. */
const transition = async (
  prisma: PrismaClient,
  sync: ExecutorFolderSync,
  from: readonly FolderSyncRecordStatus[],
  data: Prisma.ExecutorFolderSyncUpdateManyMutationInput,
): Promise<void> => {
  if (!from.includes(sync.status as FolderSyncRecordStatus)) {
    throw folderSyncError('STATE_INVALID', 'The sync changed since this screen was drawn.')
  }
  const moved = await prisma.executorFolderSync.updateMany({
    where: { executorId: sync.executorId, status: sync.status, updatedAt: sync.updatedAt }, data,
  })
  if (moved.count === 0) throw folderSyncError('STATE_INVALID', 'The sync changed since this screen was drawn.')
}

/** The captured authority: the owner, with this computer's team selected. */
const captureAuthority = (actor: AuthorizedActionContext, sync: ExecutorFolderSync): Prisma.InputJsonValue => {
  if (selectedTeamIdOf(actor.tenant) !== sync.teamId) {
    throw folderSyncError('OWNER_ONLY', 'Select this computer\'s team to allow its sync.')
  }
  return AuthorizedActionContextSchema.parse(actor) as unknown as Prisma.InputJsonValue
}

const healthCleared = (sync: ExecutorFolderSync) => sync.healthReason === null ? {} : {
  healthReason: null, healthDetail: null, healthRevision: { increment: 1 },
}

/** `POST …/folder-sync/confirm`: the owner allows sync on this computer. */
export const confirmFolderSync = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, executorId: string, input: { includeSensitive: boolean },
): Promise<FolderSyncStatusResponse> => {
  const sync = requireOwner(await loadManaged(prisma, actor, executorId))
  await transition(prisma, sync, ['requested'], {
    status: 'live', humanAuthority: captureAuthority(actor, sync), confirmedAt: new Date(),
    confirmedByUserId: callerOf(actor), includeSensitive: input.includeSensitive, ...healthCleared(sync),
  })
  return readFolderSyncStatus(prisma, actor, executorId)
}

export const pauseFolderSync = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, executorId: string,
): Promise<FolderSyncStatusResponse> => {
  const sync = requireOwner(await loadManaged(prisma, actor, executorId))
  await transition(prisma, sync, ['live'], { status: 'paused' })
  return readFolderSyncStatus(prisma, actor, executorId)
}

export const resumeFolderSync = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, executorId: string,
): Promise<FolderSyncStatusResponse> => {
  const sync = requireOwner(await loadManaged(prisma, actor, executorId))
  await transition(prisma, sync, ['paused'], { status: 'live' })
  return readFolderSyncStatus(prisma, actor, executorId)
}

/** Turned off: the authority is dropped; the daemon stops on its next call and leaves its files. */
export const disableFolderSync = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, executorId: string,
): Promise<FolderSyncStatusResponse> => {
  const managed = await loadManaged(prisma, actor, executorId)
  if (!managed.sync) throw folderSyncError('STATE_INVALID', 'This computer has not asked to sync.')
  await transition(prisma, managed.sync, ['requested', 'live', 'paused', 'needs_reauthorization', 'error'], {
    status: 'disabled', humanAuthority: Prisma.DbNull, ...healthCleared(managed.sync),
  })
  return readFolderSyncStatus(prisma, actor, executorId)
}

/** Re-captures the owner's authority and clears its health; explicit recovery only. */
export const reauthorizeFolderSync = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, executorId: string,
): Promise<FolderSyncStatusResponse> => {
  const sync = requireOwner(await loadManaged(prisma, actor, executorId))
  await transition(prisma, sync, ['needs_reauthorization', 'live', 'paused'], {
    status: sync.status === 'paused' ? 'paused' : 'live',
    humanAuthority: captureAuthority(actor, sync),
    confirmedAt: sync.confirmedAt ?? new Date(),
    confirmedByUserId: callerOf(actor),
    ...(sync.healthReason === 'needs_reauthorization' ? healthCleared(sync) : {}),
  })
  return readFolderSyncStatus(prisma, actor, executorId)
}

/** `…/held-deletes/confirm` and `…/restore`: decided for the batch the person saw. */
export const decideFolderSyncHeldDeletes = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, executorId: string,
  input: { batchId: string; decision: 'confirm' | 'restore' },
): Promise<FolderSyncStatusResponse> => {
  const managed = await loadManaged(prisma, actor, executorId)
  const sync = requireOwner(managed)
  const report = sync.lastReport ? FolderSyncReportSchema.safeParse(sync.lastReport) : null
  if (!report?.success || report.data.heldDeletes?.batchId !== input.batchId) {
    throw folderSyncError('HELD_DELETES_CHANGED', 'The held deletions changed since this screen was drawn.')
  }
  const decided = await prisma.executorFolderSync.updateMany({
    where: { executorId, updatedAt: sync.updatedAt },
    data: {
      heldDeletesBatchId: input.batchId, heldDeletesDecision: input.decision,
      heldDeletesDecidedAt: new Date(), heldDeletesDecidedByUserId: managed.userId,
    },
  })
  if (decided.count === 0) throw folderSyncError('HELD_DELETES_CHANGED', 'The held deletions changed since this screen was drawn.')
  return readFolderSyncStatus(prisma, actor, executorId)
}

/**
 * `…/conflicts/:id/resolve`: `dismiss` closes the row; `keep_mine` and
 * `keep_nessie` mark it `resolving` for the daemon. Only while the row is
 * still the one the person saw (`expectedOccurredAt`) and still open.
 */
export const resolveFolderSyncConflict = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, executorId: string, conflictId: string,
  input: { resolution: FolderSyncConflictResolution; expectedOccurredAt: string },
): Promise<{ conflict: FolderSyncConflictRow }> => {
  const managed = await loadManaged(prisma, actor, executorId)
  requireOwner(managed)
  const occurredAt = new Date(input.expectedOccurredAt)
  const dismiss = input.resolution === 'dismiss'
  const resolved = await prisma.executorFolderSyncConflict.updateMany({
    where: { id: conflictId, executorId, state: 'open', occurredAt },
    data: dismiss
      ? { state: 'resolved', resolution: 'dismiss', resolvedAt: new Date(), resolvedByUserId: managed.userId }
      : { state: 'resolving', resolution: input.resolution, resolvedByUserId: managed.userId },
  })
  if (resolved.count === 0) throw folderSyncError('STATE_INVALID', 'The conflict changed since this screen was drawn.')
  const row = await prisma.executorFolderSyncConflict.findUniqueOrThrow({ where: { id: conflictId } })
  return { conflict: conflictRow(row) }
}

/** `GET /api/executors/folder-sync`: the caller's own computers in the selected team with a sync. */
export const listFolderSyncComputers = async (
  prisma: PrismaClient, actor: AuthorizedActionContext,
): Promise<FolderSyncComputersResponse> => {
  const userId = callerOf(actor)
  if (!userId) return { computers: [] }
  const rows = await prisma.executor.findMany({
    where: {
      organizationId: actor.tenant.organizationId, removedAt: null, pairingOwnerUserId: userId, scopeKind: 'private',
      folderSync: { isNot: null }, AND: [await executorInSelectedTeamWhere(prisma, actor.tenant)],
    },
    select: { id: true, label: true, folderSync: { select: { status: true } } },
    orderBy: { label: 'asc' },
  })
  const counts = await prisma.executorFolderSyncConflict.groupBy({
    by: ['executorId'], where: { executorId: { in: rows.map((row) => row.id) }, state: 'open' }, _count: { _all: true },
  })
  const open = new Map(counts.map((count) => [count.executorId, count._count._all]))
  return FolderSyncComputersResponseSchema.parse({
    computers: rows.map((row) => ({
      executorId: row.id, name: row.label.slice(0, 255) || 'Computer',
      status: row.folderSync!.status as FolderSyncRecordStatus, openConflicts: open.get(row.id) ?? 0,
    })),
  })
}
