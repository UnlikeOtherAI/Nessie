import type { PrismaClient } from '@prisma/client'
import type { PgRealtimeTransport } from '@nessie/runtime'
import {
  FolderSyncRealtimeUpdateSchema,
  parseOrganizationId,
  parseTeamId,
  parseUserId,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import { canViewExecutor, resolveExecutorHumanAccess } from './executor-access.js'
import { executorHeartbeatCutoff, expireStaleExecutorHeartbeats } from './executor-liveness.js'
import { executorInSelectedTeamWhere } from './executor-team-scope.js'

type StatusTransport = Pick<PgRealtimeTransport, 'publishWs'>

/** Same live entitlement as the inventory, including private assignments. */
export const canReadExecutorStatus = async (
  prisma: PrismaClient,
  input: { executorId: string; organizationId: string; teamId?: string; userId: string;
    actorContext?: AuthorizedActionContext },
): Promise<boolean> => {
  // A final removal notice may reach people who could see the retained row.
  const executor = await prisma.executor.findFirst({
    where: { id: input.executorId, organizationId: input.organizationId,
      AND: [await executorInSelectedTeamWhere(prisma, input)] },
    select: { id: true, projectId: true, scopeKind: true },
  })
  return executor !== null && canViewExecutor(executor, await resolveExecutorHumanAccess(
    prisma, input.organizationId, input.userId, executor, input.actorContext,
  ))
}

/** Publish committed state; listeners recheck visibility before sending bytes. */
export const publishExecutorStatus = async (
  prisma: PrismaClient,
  transport: StatusTransport,
  executorId: string,
): Promise<void> => {
  const executor = await prisma.executor.findUnique({
    where: { id: executorId },
    select: {
      id: true, organizationId: true, status: true, statusDetail: true,
      lastSeenAt: true, ownerPausedAt: true, updatedAt: true, removedAt: true,
    },
  })
  if (!executor) return
  await transport.publishWs([{ kind: 'executor_inventory', organizationId: parseOrganizationId(executor.organizationId) }], {
    event: 'executor.status.changed',
    data: {
      executorId: executor.id, status: executor.status, statusDetail: executor.statusDetail,
      lastSeenAt: executor.lastSeenAt?.toISOString() ?? null,
      ownerPausedAt: executor.ownerPausedAt?.toISOString() ?? null,
      updatedAt: executor.updatedAt.toISOString(), removed: executor.removedAt !== null,
    },
  })
}

/**
 * A computer's folder sync changed (docs/standards/folder-sync.md → "Person
 * routes"): its status and open-conflict count, to its owner's sockets in the
 * team the sync belongs to, so their Sync tab and the Documents doorway read
 * it again without polling. Live-only, like presence: the frame names no file
 * and no folder, and a reconnect re-reads the computer anyway. An
 * organisation administrator who only sees the status reads it on demand.
 */
export const publishFolderSyncStatus = async (
  prisma: PrismaClient,
  transport: StatusTransport,
  executorId: string,
): Promise<void> => {
  const sync = await prisma.executorFolderSync.findUnique({
    where: { executorId },
    select: {
      organizationId: true, ownerUserId: true, status: true, teamId: true,
      executor: { select: { scopeKind: true } },
    },
  })
  if (!sync) return
  const openConflicts = await prisma.executorFolderSyncConflict.count({ where: { executorId, state: 'open' } })
  await transport.publishWs([{
    kind: 'user', organizationId: parseOrganizationId(sync.organizationId),
    userId: parseUserId(sync.ownerUserId), teamId: parseTeamId(sync.teamId),
  }], {
    event: 'executor.folder_sync',
    data: FolderSyncRealtimeUpdateSchema.parse({
      type: 'executor.folder_sync', executorId,
      status: sync.executor.scopeKind === 'private' ? sync.status : 'not_private',
      openConflicts,
    }),
  })
}

/**
 * A silent machine must go offline even when nobody makes another REST read.
 * Include recent lazy expirations: a command poll or REST read may have won
 * the update before this sweep. Repeated frames carry the same updatedAt.
 */
export const publishExpiredExecutorStatuses = async (
  prisma: PrismaClient,
  transport: StatusTransport,
  now = new Date(),
): Promise<void> => {
  const stale = await prisma.executor.findMany({
    where: {
      removedAt: null,
      OR: [
        { status: 'online', OR: [{ lastSeenAt: null }, { lastSeenAt: { lt: executorHeartbeatCutoff(now) } }] },
        { status: 'offline', statusDetail: 'Executor heartbeat expired.',
          updatedAt: { gte: new Date(now.getTime() - 60_000) } },
      ],
    },
    select: { id: true },
    orderBy: { id: 'asc' },
  })
  for (const executor of stale) {
    await expireStaleExecutorHeartbeats(prisma, { executorId: executor.id }, now)
    await publishExecutorStatus(prisma, transport, executor.id)
  }
}
