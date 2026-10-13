import type { CommsProvider, Prisma, PrismaClient } from '@prisma/client'
import type { SyncCursorExpiredError } from '@nessie/comms-connect'

export type SyncPhase = 'history' | 'incremental'
type SyncJob = Prisma.CommsSyncJobGetPayload<object>

const nativeMail = (provider: CommsProvider): boolean => provider === 'google' || provider === 'microsoft'

/** Strip history pagination from a Gmail checkpoint; Graph history bootstrap
 * has no arrival cutoff and must establish a fresh filtered delta baseline. */
const monitoringCursor = (provider: CommsProvider, raw: string | null): string | null => {
  if (!raw) return null
  try {
    const cursor: unknown = JSON.parse(raw)
    if (!cursor || typeof cursor !== 'object' || Array.isArray(cursor)) return null
    const value = cursor as Record<string, unknown>
    if (provider === 'google' && typeof value.historyId === 'string' && /^\d+$/.test(value.historyId)) {
      return JSON.stringify({ historyId: value.historyId })
    }
    return null
  } catch { return null }
}

/** Expired mail cursors recover the bounded gap after a successful sync; a
 * never-initialized account establishes its first baseline. No full-mailbox
 * import is implicit. Explicit resource imports keep their own phase. */
export const resetJobForResync = async (
  prisma: PrismaClient,
  job: SyncJob,
  connection: { provider: CommsProvider; lastSuccessfulSyncAt: Date | null; initialSyncCompletedAt: Date | null },
  error: SyncCursorExpiredError,
): Promise<void> => {
  const monitor = nativeMail(connection.provider) && !job.resourceId
  let oldest = connection.lastSuccessfulSyncAt
    ? new Date(connection.lastSuccessfulSyncAt.getTime() - 24 * 60 * 60 * 1000) : null
  // The overlap cannot admit mail from before monitoring was established.
  if (monitor && oldest && connection.initialSyncCompletedAt && connection.initialSyncCompletedAt > oldest) {
    oldest = connection.initialSyncCompletedAt
  }
  await prisma.commsSyncJob.update({ where: { id: job.id }, data: {
    phase: monitor ? 'incremental' : 'history',
    cursor: monitor && oldest && connection.provider === 'google'
      ? JSON.stringify({ kind: 'recovery', arrivalSince: oldest.toISOString() }) : null,
    status: 'pending',
    oldestImportedAt: oldest, newestImportedAt: null, lastError: error.message,
  } })
}

/** Resume the last advanced checkpoint. Legacy connection-level native history
 * rows are implicit OAuth/startup work: recover them in place under the same
 * connection lease. A resource-scoped history row is never commandeered. */
export const getOrCreateSyncJob = async (
  prisma: PrismaClient,
  params: { connectionId: string; resourceId?: string; phase: SyncPhase; provider: CommsProvider },
): Promise<{ job: SyncJob; alreadyComplete: boolean }> => {
  const scope = { connectionId: params.connectionId, resourceId: params.resourceId ?? null }
  const latest = await prisma.commsSyncJob.findFirst({
    where: { ...scope, phase: params.phase }, orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
  })
  const monitor = nativeMail(params.provider) && !params.resourceId && params.phase === 'incremental'
  const implicit = monitor ? await prisma.commsSyncJob.findFirst({
    where: { ...scope, phase: 'history', status: { not: 'completed' } },
    orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
  }) : null
  const watch = !latest?.cursor && (!latest || implicit)
    && params.provider === 'google' && params.phase === 'incremental'
    ? await prisma.commsSubscription.findFirst({
      where: { connectionId: params.connectionId, provider: 'google', status: 'active' },
      orderBy: { createdAt: 'asc' }, select: { clientState: true },
    }) : null
  if (implicit) {
    const job = await prisma.commsSyncJob.update({ where: { id: implicit.id }, data: {
      phase: 'incremental', status: 'running', lastError: null,
      cursor: latest?.cursor ?? monitoringCursor(params.provider, implicit.cursor)
        ?? (watch?.clientState ? JSON.stringify({ historyId: watch.clientState }) : null),
      oldestImportedAt: null, newestImportedAt: null,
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
  const job = await prisma.commsSyncJob.create({ data: {
    ...scope, phase: params.phase, status: 'running',
    cursor: latest?.cursor ?? (monitor ? monitoringCursor(params.provider, baseline?.cursor ?? null) : baseline?.cursor)
      ?? (watch?.clientState ? JSON.stringify({ historyId: watch.clientState }) : null),
    oldestImportedAt: latest?.oldestImportedAt ?? null, newestImportedAt: latest?.newestImportedAt ?? null,
  } })
  return { job, alreadyComplete: false }
}
