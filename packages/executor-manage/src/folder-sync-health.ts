import { Prisma } from '@prisma/client'
import type { FolderSyncHealthReason, FolderSyncRecordStatus } from '@nessie/schemas'
import { queueUserAlertDelivery } from '@nessie/runtime'

/**
 * A computer's sync owns the way its owner finds out it stopped
 * (docs/standards/capability-health-alerts.md): every health transition bumps
 * `healthRevision`, is claimed by one conditional UPDATE that carries the
 * revision it read, and writes at most one `executor_folder_sync` alert keyed
 * by that revision. A transition to healthy rings nothing; recovery is an
 * explicit person action (`reauthorizeFolderSync`), never automatic.
 */

type Tx = Prisma.TransactionClient

export type FolderSyncHealthTransition = {
  executorId: string
  /** The revision the caller read; a concurrent transition wins and this one does nothing. */
  fromRevision: number
  reason: FolderSyncHealthReason | null
  detail?: string | null
  /** Move the status too (`needs_reauthorization` when the captured authority was denied). */
  status?: FolderSyncRecordStatus
  /** Only from these statuses; absent means any. */
  onlyFrom?: readonly FolderSyncRecordStatus[]
}

export const folderSyncHealthEventKey = (executorId: string, healthRevision: number): string =>
  `folder-sync-health:${executorId}:${healthRevision}`

export const folderSyncConflictEventKey = (conflictId: string): string => `folder-sync-conflict:${conflictId}`

/** One alert row; a second write of the same event key is a no-op. */
const ringOwner = async (
  tx: Tx,
  input: { organizationId: string; ownerUserId: string; executorId: string; eventKey: string;
    metadata: Record<string, unknown> },
): Promise<void> => {
  const created = await tx.userAlert.createManyAndReturn({
    data: [{
      organizationId: input.organizationId,
      userId: input.ownerUserId,
      kind: 'executor_folder_sync',
      executorId: input.executorId,
      eventKey: input.eventKey,
      metadata: input.metadata as Prisma.InputJsonValue,
    }],
    skipDuplicates: true,
    select: { id: true },
  })
  await queueUserAlertDelivery(tx, created)
}

/**
 * Claims one health transition and rings the owner once for it. Answers the
 * new revision, or null when the row had already moved on (another replica's
 * transition, or the same reason already recorded).
 */
export const transitionFolderSyncHealthInTransaction = async (
  tx: Tx,
  input: FolderSyncHealthTransition,
): Promise<number | null> => {
  const statusClause = input.onlyFrom
    ? Prisma.sql`AND status IN (${Prisma.join([...input.onlyFrom])})`
    : Prisma.empty
  const rows = await tx.$queryRaw<Array<{ healthRevision: number; organizationId: string; ownerUserId: string }>>(
    Prisma.sql`
      UPDATE executor_folder_syncs
      SET health_reason = ${input.reason}::text,
          health_detail = ${input.detail ?? null}::text,
          health_revision = health_revision + 1,
          ${input.status ? Prisma.sql`status = ${input.status}::text,` : Prisma.empty}
          updated_at = now()
      WHERE executor_id = ${input.executorId}::uuid
        AND health_revision = ${input.fromRevision}
        AND (health_reason IS DISTINCT FROM ${input.reason}::text
          ${input.status ? Prisma.sql`OR status IS DISTINCT FROM ${input.status}::text` : Prisma.empty})
        ${statusClause}
      RETURNING health_revision AS "healthRevision", organization_id::text AS "organizationId",
        owner_user_id::text AS "ownerUserId"`,
  )
  const claimed = rows[0]
  if (!claimed) return null
  if (input.reason !== null) {
    await ringOwner(tx, {
      organizationId: claimed.organizationId,
      ownerUserId: claimed.ownerUserId,
      executorId: input.executorId,
      eventKey: folderSyncHealthEventKey(input.executorId, claimed.healthRevision),
      metadata: { type: 'health', reason: input.reason, healthRevision: claimed.healthRevision },
    })
  }
  return claimed.healthRevision
}

/** The owner hears of a newly reported conflict row once (R7). */
export const alertFolderSyncConflictInTransaction = (
  tx: Tx,
  input: { organizationId: string; ownerUserId: string; executorId: string; conflictId: string; reason: string },
): Promise<void> => ringOwner(tx, {
  organizationId: input.organizationId,
  ownerUserId: input.ownerUserId,
  executorId: input.executorId,
  eventKey: folderSyncConflictEventKey(input.conflictId),
  metadata: { type: 'conflict', conflictId: input.conflictId, reason: input.reason },
})
