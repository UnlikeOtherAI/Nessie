import type { ExecutorFolderSyncUpload, Prisma, PrismaClient } from '@prisma/client'
import type { FileService } from '@nessie/runtime'

import { folderSyncError } from './folder-sync-errors.js'
import { writeTransaction } from './folder-sync-write-support.js'

const ATTEMPT_LEASE_MS = 60 * 60 * 1000
const CLEANUP_BATCH = 100

type AttemptFiles = Pick<FileService, 'beginMultipartStore' | 'appendPart' | 'discardMultipartPart'>
type SessionResult = { partsReceived: number[] }

export const lockUploadSession = async (tx: Prisma.TransactionClient, sessionId: string) => {
  const [row] = await tx.$queryRaw<Array<Pick<ExecutorFolderSyncUpload,
    'partsReceived' | 'completedAt' | 'expiresAt' | 'result'>>>`
    SELECT result, parts_received AS "partsReceived", completed_at AS "completedAt", expires_at AS "expiresAt"
    FROM executor_folder_sync_uploads WHERE id = ${sessionId}::uuid FOR UPDATE`
  if (!row) throw folderSyncError('UPLOAD_EXPIRED', 'The upload session is gone; begin again.')
  return row
}

/** Read the committed attempt for each ordinal while the caller holds the session lock. */
export const readSelectedPartKeys = (tx: Prisma.TransactionClient, uploadId: string) =>
  tx.executorFolderSyncPartAttempt.findMany({
    where: { uploadId, state: 'selected' },
    orderBy: { partNumber: 'asc' }, select: { uploadKey: true, partNumber: true },
  })

export const readSelectedMultipartParts = async (tx: Prisma.TransactionClient, session: ExecutorFolderSyncUpload) => {
  const selected = await readSelectedPartKeys(tx, session.id)
  if (selected.length !== session.partCount || selected.some((part, i) => part.partNumber !== i + 1)) {
    throw folderSyncError('UPLOAD_INVALID', 'Not every part has arrived.')
  }
  return { organizationId: session.organizationId, uploadKey: session.storageKey!, partCount: session.partCount,
    expectedDigest: session.digest, partUploadKeys: selected.map(part => part.uploadKey) }
}

/** Forget these ordinals so a resumed upload sends them again. Keep their read leases. */
export const resetSelectedParts = async (
  tx: Prisma.TransactionClient, uploadId: string, partNumbers: number[], now: Date,
): Promise<void> => {
  await tx.$executeRaw`
    UPDATE executor_folder_sync_part_attempts SET state = 'retired', cleanup_at = GREATEST(cleanup_at, ${now})
    WHERE upload_id = ${uploadId}::uuid AND state = 'selected' AND part_number = ANY(${partNumbers}::integer[])`
  await tx.$executeRaw`
    UPDATE executor_folder_sync_uploads
    SET parts_received = ARRAY(SELECT p FROM unnest(parts_received) AS p WHERE NOT p = ANY(${partNumbers}::integer[])),
        part_digests = part_digests - ${partNumbers.map(String)}::text[], updated_at = now()
    WHERE id = ${uploadId}::uuid`
}

/** Selected keys use cleanupAt as a read lease. Retirement keeps that lease in force. */
export const retireUploadParts = async (tx: Prisma.TransactionClient, uploadIds: string[], now: Date) => {
  await tx.$executeRaw`
    UPDATE executor_folder_sync_part_attempts
    SET state = 'retired', cleanup_at = CASE WHEN state = 'selected' THEN GREATEST(cleanup_at, ${now}) ELSE ${now} END
    WHERE upload_id = ANY(${uploadIds}::uuid[]) AND state <> 'retired'`
}

/**
 * Claim cleanup before touching storage, so a pending attempt can no longer be selected.
 * For an uncertain PUT, retain the row and revisit the key even after a successful delete.
 * The object store can finish a request after its sender or session has gone away.
 */
export const sweepMultipartPartAttempts = async (
  db: PrismaClient, files: Pick<FileService, 'discardMultipartPart'>, now: Date, uploadId?: string,
): Promise<void> => {
  const retryAt = new Date(now.getTime() + ATTEMPT_LEASE_MS)
  for (;;) {
    const claimed = await db.$queryRaw<Array<{
      id: string; organizationId: string; uploadKey: string; partNumber: number; putSettled: boolean
    }>>`
      WITH due AS (
        SELECT a.id FROM executor_folder_sync_part_attempts a
        WHERE (${uploadId ?? null}::uuid IS NULL OR a.upload_id = ${uploadId ?? null}::uuid)
          AND ((a.state <> 'selected' AND a.cleanup_at <= ${now})
            OR (a.state = 'selected' AND (a.cleanup_at IS NULL OR a.cleanup_at <= ${now}) AND NOT EXISTS (
              SELECT 1 FROM executor_folder_sync_uploads u WHERE u.id = a.upload_id
            )))
        ORDER BY a.cleanup_at, a.id LIMIT ${CLEANUP_BATCH} FOR UPDATE OF a SKIP LOCKED
      )
      UPDATE executor_folder_sync_part_attempts a SET state = 'retired', cleanup_at = ${retryAt}
      FROM due WHERE a.id = due.id
      RETURNING a.id, a.organization_id AS "organizationId", a.upload_key AS "uploadKey",
        a.part_number AS "partNumber", a.put_settled AS "putSettled"`
    for (const { id, putSettled, ...part } of claimed) {
      try {
        await files.discardMultipartPart(part)
        if (putSettled) await db.executorFolderSyncPartAttempt.deleteMany({ where: { id, state: 'retired' } })
      } catch {
        // Keep the claim for the next sweep if storage or database cleanup failed.
      }
    }
    if (claimed.length < CLEANUP_BATCH) return
  }
}

export const writeMultipartPart = async (
  prisma: PrismaClient, files: AttemptFiles, session: ExecutorFolderSyncUpload,
  { partNumber, bytes, digest }: { partNumber: number; bytes: Buffer; digest: string }, now: Date,
): Promise<SessionResult> => {
  const { organizationId, id: uploadId } = session
  const { uploadKey } = files.beginMultipartStore({ organizationId })
  const attempt = await prisma.executorFolderSyncPartAttempt.create({
    data: { uploadId, organizationId, uploadKey, partNumber, cleanupAt: new Date(now.getTime() + ATTEMPT_LEASE_MS) },
    select: { id: true },
  })
  let writing: Promise<void> | undefined
  try {
    writing = files.appendPart({ organizationId, uploadKey, partNumber, bytes })
    await writing
    return await writeTransaction(prisma, async tx => {
      const current = await lockUploadSession(tx, uploadId)
      if (current.completedAt) return { partsReceived: current.partsReceived }
      if (current.expiresAt <= now) throw folderSyncError('UPLOAD_EXPIRED', 'The upload session is gone; begin again.')
      const readyAt = new Date()
      await tx.$executeRaw`
        UPDATE executor_folder_sync_part_attempts
        SET state = 'retired', cleanup_at = GREATEST(cleanup_at, ${readyAt})
        WHERE upload_id = ${uploadId}::uuid AND part_number = ${partNumber} AND state = 'selected'`
      const selected = await tx.executorFolderSyncPartAttempt.updateMany({
        where: { id: attempt.id, state: 'pending', cleanupAt: { gt: readyAt } },
        data: { state: 'selected', putSettled: true, cleanupAt: null },
      })
      if (!selected.count) throw folderSyncError('UPLOAD_EXPIRED', 'The upload session is gone; begin again.')
      const [updated] = await tx.$queryRaw<SessionResult[]>`
        UPDATE executor_folder_sync_uploads
        SET parts_received = (SELECT array_agg(DISTINCT part ORDER BY part)
                              FROM unnest(parts_received || ARRAY[${partNumber}::integer]) AS part),
            part_digests = part_digests || jsonb_build_object(${String(partNumber)}::text, ${digest}::text),
            updated_at = now()
        WHERE id = ${uploadId}::uuid
        RETURNING parts_received AS "partsReceived"`
      return updated!
    })
  } finally {
    // Record a settled PUT even when the selection transaction failed.
    // A failed PUT has an unknown storage outcome and keeps its cleanup record.
    const putSettled = !writing || await writing.then(() => true, () => false)
    const finishedAt = new Date()
    await prisma.executorFolderSyncPartAttempt.updateMany({
      where: { id: attempt.id, putSettled: false },
      data: { state: 'retired', putSettled, cleanupAt: finishedAt },
    }).then(() => sweepMultipartPartAttempts(prisma, files, finishedAt, uploadId)).catch(() => undefined)
  }
}
