import { Prisma } from '@prisma/client'
import { queueJobLiveSql } from '@nessie/db'
import { RUN_AUTO_CONTINUATION_TOPIC } from '@nessie/schemas'

/** Reserve unused narrative notes for the settled root. Keep consumed notes
 * and their disclosure evidence intact for recovery and replay. Call under
 * the delegation lock in the transaction that settles this conversation. */
export const retireReturnCheckpoints = async (tx: Prisma.TransactionClient, rootRunId: string) => {
  await tx.runCheckpoint.updateMany({
    where: { consumedByRunId: null, reason: { not: 'crash' }, run: {
      delegationInvocationId: null, OR: [{ id: rootRunId }, { delegationRootRunId: rootRunId }],
    } },
    data: { consumedByRunId: rootRunId, consumedAt: new Date() },
  })
}

/** The first wake was committed with the stopped run. Later busy-slot
 * retries use their own job keys but always name this checkpoint. A pause
 * or a coordinator waiting for child fan-in has no such automatic wake. */
export const abandonedHandover = Prisma.sql`(
  r.status = 'completed' AND cp.consumed_by_run_id IS NULL AND cp.reason NOT IN ('crash', 'paused')
  AND EXISTS (SELECT 1 FROM queue_jobs first_wake
    WHERE first_wake.idempotency_key = 'run:continue:return:' || r.id::text
      AND first_wake.topic = ${RUN_AUTO_CONTINUATION_TOPIC}
      AND first_wake.payload->>'checkpointId' = cp.id::text)
  AND NOT EXISTS (SELECT 1 FROM queue_jobs wake
    WHERE wake.topic = ${RUN_AUTO_CONTINUATION_TOPIC} AND wake.payload->>'checkpointId' = cp.id::text
      AND ${queueJobLiveSql('wake')})
  AND NOT EXISTS (SELECT 1 FROM runs successor WHERE successor.continuation_of_run_id = r.id)
)`

export type ReturnCheckpoint = { id: string; evidenceLost: boolean; orphaned?: boolean }

export const lockReturnCheckpoint = async (tx: Prisma.TransactionClient, runId: string,
  checkpoint: ReturnCheckpoint) => {
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM run_checkpoints WHERE id = ${checkpoint.id}::uuid AND run_id = ${runId}::uuid
      AND consumed_by_run_id IS NULL FOR UPDATE`
  if (!locked.length || !checkpoint.orphaned) return locked.length > 0
  const abandoned = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT r.id FROM runs r JOIN run_checkpoints cp ON cp.run_id = r.id
    WHERE r.id = ${runId}::uuid AND cp.id = ${checkpoint.id}::uuid AND ${abandonedHandover}`)
  return abandoned.length > 0
}

/** A successor can fail before setup adds its predecessor's evidence to the
 * live sink. The writer's run basis and the checkpoint's private authors
 * still govern whether a recovered notice must report a revoked source. */
export const recoveryLineage = async (tx: Prisma.TransactionClient, runId: string) => {
  const stored = await tx.run.findUniqueOrThrow({ where: { id: runId }, select: {
    basisScopes: true, triggerMessage: { select: { basisScopes: true, disclosureSources: true } },
    checkpoint: { select: { disclosureSources: true } },
  } })
  if (!stored.triggerMessage) return undefined
  const consumed = await tx.runCheckpoint.findMany({ where: { consumedByRunId: runId },
    select: { disclosureSources: true, run: { select: { basisScopes: true } } } })
  return {
    basis: [...stored.basisScopes, ...stored.triggerMessage.basisScopes,
      ...consumed.flatMap(cp => cp.run.basisScopes)],
    privateSources: [...stored.triggerMessage.disclosureSources, ...stored.checkpoint?.disclosureSources ?? [],
      ...consumed.flatMap(cp => cp.disclosureSources)],
  }
}
