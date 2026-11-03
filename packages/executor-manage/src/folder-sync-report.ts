import { Prisma, type ExecutorFolderSync, type PrismaClient } from '@prisma/client'
import type {
  ConflictReport,
  FolderSyncHealthReason,
  FolderSyncReport,
  FolderSyncReportRequest,
  FolderSyncReportResponse,
} from '@nessie/schemas'

import { admitFolderSyncSignature, signedPayloadOf } from './folder-sync-authority.js'
import { folderSyncError } from './folder-sync-errors.js'
import {
  alertFolderSyncConflictInTransaction,
  transitionFolderSyncHealthInTransaction,
} from './folder-sync-health.js'
import { writeTransaction } from './folder-sync-write-support.js'

/**
 * `POST /api/executor-daemon/sync/report`: the engine's state, its conflict
 * rows and what it resolved, accepted in every status but `disabled` (a
 * turned-off sync stores nothing and answers `disabled`, so the daemon stops).
 *
 * Conflict rows are upserted by `(executorId, clientConflictId)`: a new row
 * rings the owner once; the same row with the same `occurredAt` changes
 * nothing; a re-report with a new `occurredAt` reopens it, which is how a
 * resolution that met drift goes back to the person (C32). The report moves
 * the sync's health (`root_missing`, `disk_full`, `held_deletes`) with one
 * alert per transition; `needs_reauthorization` is only ever cleared by the
 * person.
 *
 * The answer relays the person's decisions: the held-deletes choice while the
 * daemon still holds that batch, and each `keep_mine`/`keep_nessie` with the
 * `occurredAt` the person saw.
 *
 * Stored on the row (`lastReport`) is `FolderSyncReport`; a conflict row's
 * `detail` is `{ headVersionId, copyContentHash, reportedAt }`.
 */

export type FolderSyncReportOutcome = {
  response: FolderSyncReportResponse
  sync: ExecutorFolderSync
  /** Rows created by this report, for a realtime update. */
  newConflicts: number
}

const healthOf = (report: FolderSyncReport): FolderSyncHealthReason | null => {
  if (report.state === 'root_missing') return 'root_missing'
  if (report.state === 'disk_full') return 'disk_full'
  if (report.heldDeletes) return 'held_deletes'
  return null
}

const conflictFields = (report: ConflictReport, now: Date) => ({
  kind: report.kind,
  reason: report.reason,
  relPath: report.relPath,
  pageId: report.pageId,
  copy: report.copy ? report.copy as Prisma.InputJsonValue : Prisma.DbNull,
  detail: {
    headVersionId: report.headVersionId ?? null,
    copyContentHash: report.copy?.contentHash ?? null,
    reportedAt: now.toISOString(),
  },
  occurredAt: new Date(report.occurredAt),
})

const upsertConflict = async (
  tx: Prisma.TransactionClient,
  sync: ExecutorFolderSync,
  report: ConflictReport,
  now: Date,
): Promise<boolean> => {
  const where = {
    executorId_clientConflictId: { executorId: sync.executorId, clientConflictId: report.clientConflictId },
  }
  const existing = await tx.executorFolderSyncConflict.findUnique({ where, select: { id: true, occurredAt: true } })
  const fields = conflictFields(report, now)
  if (!existing) {
    const created = await tx.executorFolderSyncConflict.create({
      data: {
        ...fields, executorId: sync.executorId, organizationId: sync.organizationId,
        clientConflictId: report.clientConflictId,
      },
      select: { id: true },
    })
    await alertFolderSyncConflictInTransaction(tx, {
      organizationId: sync.organizationId, ownerUserId: sync.ownerUserId, executorId: sync.executorId,
      conflictId: created.id, reason: report.reason,
    })
    return true
  }
  if (existing.occurredAt.getTime() === fields.occurredAt.getTime()) return false
  await tx.executorFolderSyncConflict.update({
    where,
    data: { ...fields, state: 'open', resolution: null, resolvedAt: null, resolvedByUserId: null },
  })
  return false
}

export const reportFolderSync = async (
  prisma: PrismaClient,
  body: FolderSyncReportRequest,
  now = new Date(),
): Promise<FolderSyncReportOutcome> => {
  const { executor, sync: admitted } = await admitFolderSyncSignature(prisma, {
    ...body, payload: signedPayloadOf(body),
  }, now)
  if (!admitted) throw folderSyncError('NOT_REQUESTED', 'Turn sync on for this computer first.')
  const quiet = { heldDeletes: null, resolveConflicts: [] }
  if (admitted.status === 'disabled') {
    return { sync: admitted, newConflicts: 0, response: { status: 'disabled', instructions: quiet } }
  }
  const report: FolderSyncReport = {
    state: body.state, counts: body.counts, lastReconcileAt: body.lastReconcileAt, heldDeletes: body.heldDeletes,
  }
  return writeTransaction(prisma, async (tx) => {
    // One report at a time per computer: the health claim and the relay read one row.
    await tx.$queryRaw`SELECT executor_id FROM executor_folder_syncs WHERE executor_id = ${executor.id}::uuid FOR UPDATE`
    let sync = await tx.executorFolderSync.findUniqueOrThrow({ where: { executorId: executor.id } })
    let newConflicts = 0
    for (const conflict of body.conflicts) {
      if (await upsertConflict(tx, sync, conflict, now)) newConflicts += 1
    }
    for (const resolved of body.resolved) {
      await tx.executorFolderSyncConflict.updateMany({
        where: { executorId: executor.id, clientConflictId: resolved.clientConflictId, state: { not: 'resolved' } },
        data: { state: 'resolved', resolution: resolved.resolution, resolvedAt: now },
      })
    }
    const held = sync.heldDeletesBatchId
    const relayHeld = held !== null && body.heldDeletes?.batchId === held && sync.heldDeletesDecision !== null
    sync = await tx.executorFolderSync.update({
      where: { executorId: executor.id },
      data: {
        lastReport: report as unknown as Prisma.InputJsonValue,
        lastReportAt: now,
        // The daemon no longer holds the decided batch: the decision is spent.
        ...(held !== null && !relayHeld ? {
          heldDeletesBatchId: null, heldDeletesDecision: null,
          heldDeletesDecidedAt: null, heldDeletesDecidedByUserId: null,
        } : {}),
      },
    })
    const desired = healthOf(report)
    if (sync.healthReason !== 'needs_reauthorization' && sync.healthReason !== desired) {
      await transitionFolderSyncHealthInTransaction(tx, {
        executorId: executor.id, fromRevision: sync.healthRevision, reason: desired, detail: null,
      })
      sync = await tx.executorFolderSync.findUniqueOrThrow({ where: { executorId: executor.id } })
    }
    const resolving = await tx.executorFolderSyncConflict.findMany({
      where: { executorId: executor.id, state: 'resolving' },
      orderBy: { occurredAt: 'asc' },
      select: { clientConflictId: true, resolution: true, occurredAt: true },
    })
    return {
      sync,
      newConflicts,
      response: {
        status: sync.status as FolderSyncReportResponse['status'],
        instructions: {
          heldDeletes: relayHeld
            ? { batchId: held!, decision: sync.heldDeletesDecision as 'confirm' | 'restore' }
            : null,
          resolveConflicts: resolving
            .filter((row) => row.resolution === 'keep_mine' || row.resolution === 'keep_nessie')
            .map((row) => ({
              clientConflictId: row.clientConflictId,
              resolution: row.resolution as 'keep_mine' | 'keep_nessie',
              expectedOccurredAt: row.occurredAt.toISOString(),
            })),
        },
      },
    }
  })
}
