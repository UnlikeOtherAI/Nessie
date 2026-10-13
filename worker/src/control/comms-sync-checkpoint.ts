import type { CommsProvider, Prisma, PrismaClient } from '@prisma/client'
import type { SyncCursorExpiredError } from '@nessie/comms-connect'

export type SyncPhase = 'history' | 'incremental'
type SyncJob = Prisma.CommsSyncJobGetPayload<object>
type SyncConnection = {
  provider: CommsProvider
  lastSuccessfulSyncAt: Date | null
  initialSyncCompletedAt: Date | null
}

const nativeMail = (provider: CommsProvider): boolean => provider === 'google' || provider === 'microsoft'

/** Strip Gmail list pagination. Preserve completed Graph delta checkpoints;
 * incomplete, unfiltered history paging needs a fresh bounded arrival walk. */
const monitoringCursor = (connection: SyncConnection, raw: string | null): string | null => {
  if (!raw) return null
  try {
    const cursor: unknown = JSON.parse(raw)
    if (!cursor || typeof cursor !== 'object' || Array.isArray(cursor)) return null
    const value = cursor as Record<string, unknown>
    if (connection.provider === 'google' && typeof value.historyId === 'string' && /^\d+$/.test(value.historyId)) {
      return JSON.stringify({ historyId: value.historyId })
    }
    if (connection.provider === 'microsoft' && value.kind === 'incremental' && Array.isArray(value.folders)) {
      const origin = connection.initialSyncCompletedAt ?? connection.lastSuccessfulSyncAt ?? new Date()
      return JSON.stringify({ ...value,
        ...(value.arrivalSince === undefined ? { arrivalSince: origin.toISOString() } : {}),
      })
    }
    return null
  } catch { return null }
}

const recoveryStart = (connection: SyncConnection): Date | null => {
  let oldest = connection.lastSuccessfulSyncAt
    ? new Date(connection.lastSuccessfulSyncAt.getTime() - 24 * 60 * 60 * 1000) : null
  if (oldest && connection.initialSyncCompletedAt && connection.initialSyncCompletedAt > oldest) {
    oldest = connection.initialSyncCompletedAt
  }
  return oldest
}

const recoveryCursor = (provider: CommsProvider, oldest: Date | null): string | null =>
  oldest && provider === 'google' ? JSON.stringify({ kind: 'recovery', arrivalSince: oldest.toISOString() }) : null

/** Expired mail cursors recover the bounded gap after a successful sync; a
 * never-initialized account establishes its first baseline. No full-mailbox
 * import is implicit. Explicit resource imports keep their own phase. */
export const resetJobForResync = async (
  prisma: PrismaClient,
  job: SyncJob,
  connection: SyncConnection,
  error: SyncCursorExpiredError,
): Promise<void> => {
  const monitor = nativeMail(connection.provider) && !job.resourceId
  // The overlap cannot admit mail from before monitoring was established.
  const oldest = monitor ? recoveryStart(connection) : connection.lastSuccessfulSyncAt
    ? new Date(connection.lastSuccessfulSyncAt.getTime() - 24 * 60 * 60 * 1000) : null
  await prisma.commsSyncJob.update({ where: { id: job.id }, data: {
    phase: monitor ? 'incremental' : 'history',
    cursor: monitor ? recoveryCursor(connection.provider, oldest) : null,
    status: 'pending',
    oldestImportedAt: oldest, newestImportedAt: null, lastError: error.message,
  } })
}

/** Resume the last advanced checkpoint. Legacy connection-level native history
 * rows are implicit OAuth/startup work: recover them in place under the same
 * connection lease. A resource-scoped history row is never commandeered. */
export const getOrCreateSyncJob = async (
  prisma: PrismaClient,
  params: { connectionId: string; resourceId?: string; phase: SyncPhase; connection: SyncConnection },
): Promise<{ job: SyncJob; alreadyComplete: boolean }> => {
  const scope = { connectionId: params.connectionId, resourceId: params.resourceId ?? null }
  const latest = await prisma.commsSyncJob.findFirst({
    where: { ...scope, phase: params.phase }, orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
  })
  const monitor = nativeMail(params.connection.provider) && !params.resourceId && params.phase === 'incremental'
  const implicit = monitor ? await prisma.commsSyncJob.findFirst({
    where: { ...scope, phase: 'history', status: { not: 'completed' } },
    orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
  }) : null
  const watch = !latest?.cursor && (!latest || implicit)
    && params.connection.provider === 'google' && params.phase === 'incremental'
    ? await prisma.commsSubscription.findFirst({
      where: { connectionId: params.connectionId, provider: 'google', status: 'active' },
      orderBy: { createdAt: 'asc' }, select: { clientState: true },
    }) : null
  if (implicit) {
    const oldest = latest?.oldestImportedAt ?? recoveryStart(params.connection)
    const job = await prisma.commsSyncJob.update({ where: { id: implicit.id }, data: {
      phase: 'incremental', status: 'running', lastError: null,
      cursor: latest?.cursor ?? monitoringCursor(params.connection, implicit.cursor)
        ?? recoveryCursor(params.connection.provider, oldest)
        ?? (watch?.clientState ? JSON.stringify({ historyId: watch.clientState }) : null),
      oldestImportedAt: oldest, newestImportedAt: latest?.newestImportedAt ?? null,
    } })
    return { job, alreadyComplete: false }
  }
  if (params.phase === 'history' && latest?.status === 'completed') {
    return { job: latest, alreadyComplete: true }
  }
  if (latest && latest.status !== 'completed') {
    const job = await prisma.commsSyncJob.update({ where: { id: latest.id }, data: { status: 'running' } })
    return { job, alreadyComplete: false }
  }
  const baseline = !latest && params.phase === 'incremental'
    ? await prisma.commsSyncJob.findFirst({
      where: { ...scope, phase: 'history', status: 'completed' },
      orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
    }) : null
  const baselineCursor = monitor
    ? monitoringCursor(params.connection, baseline?.cursor ?? null) : baseline?.cursor
  const job = await prisma.commsSyncJob.create({ data: {
    ...scope, phase: params.phase, status: 'running',
    cursor: latest?.cursor ?? baselineCursor
      ?? (watch?.clientState ? JSON.stringify({ historyId: watch.clientState }) : null),
    oldestImportedAt: latest?.oldestImportedAt ?? null, newestImportedAt: latest?.newestImportedAt ?? null,
  } })
  return { job, alreadyComplete: false }
}
