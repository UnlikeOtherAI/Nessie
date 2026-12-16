import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { ExecutorManagedSessionEvidenceSchema, executorManagedSessionEvidenceInput } from '@nessie/schemas'
import { parseCodingBridgeDocument } from './executor-coding-bridge-answer.js'
import { definitiveStartRefusal } from './dev-session-slots.js'
import { observeNativeWriter } from './dev-ticket-writer.js'

/** The daemon's sealed start receipt can outlive its caller. A withdrawn
 * receipt binds only cleanup, never a session grant, result, cost or wake. */
export async function reconcileWithdrawnNativeStart(tx: Prisma.TransactionClient, input: {
  commandId: string; executorId: string; workId: string; ownerKey: string | null; generation: string | null
  hosted: boolean; withdrawn: boolean
}, result: Record<string, unknown>) {
  const { executorId, commandId, workId, ownerKey } = input
  const claim = await tx.devTicketWriter.findFirst({ where: { id: commandId, source: 'native',
    workId, machineId: executorId, releasedAt: null }, select: { sessionId: true, createdAt: true } })
  if (!claim) return
  const answer = parseCodingBridgeDocument(result)
  if (answer.kind === 'bridge_error' && definitiveStartRefusal(answer.code, answer.beforeSpawn)
    && !result.requiresReconciliation && !claim.sessionId) {
    await tx.devTicketWriter.updateMany({ where: { id: commandId, sessionId: null },
      data: { releasedAt: new Date(), noWork: true } })
    await tx.devSessionSlot.deleteMany({ where: { executorId, commandId, sessionId: null } })
    return
  }
  if (!input.withdrawn || !ownerKey || answer.kind !== 'answer' || result.success !== true) return
  const { sessionId, startEvidence, startPhase } = answer.body
  if (typeof sessionId !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(sessionId)
    || claim.sessionId && claim.sessionId !== sessionId) return
  if (input.hosted || input.generation) {
    const proof = ExecutorManagedSessionEvidenceSchema.safeParse(startEvidence)
    if (!proof.success || proof.data.executorId !== executorId || proof.data.startCommandId !== commandId
      || proof.data.originalOwnerGeneration !== input.generation || proof.data.ownerKey !== ownerKey
      || proof.data.sessionId !== sessionId || startPhase !== 'request_and_host_created'
      || proof.data.evidenceDigest !== createHash('sha256')
        .update(executorManagedSessionEvidenceInput(proof.data)).digest('hex')) return
  }
  const existing = await tx.executorHostSession.findUnique({ where: { executorId_sessionId: { executorId, sessionId } },
    select: { ownerKey: true, firstObservedAt: true } })
  if (existing && (existing.ownerKey !== ownerKey || !existing.firstObservedAt
    || existing.firstObservedAt < claim.createdAt)) return
  await observeNativeWriter(tx, executorId, commandId, { sessionId })
  await tx.devSessionSlot.updateMany({ where: { executorId, commandId, sessionId: null }, data: { sessionId } })
  const withdrawnAt = (await tx.$queryRaw<{ at: Date }[]>`SELECT clock_timestamp() AS at`)[0]!.at
  await tx.devTicketWriter.updateMany({ where: { id: commandId, withdrawnAt: null }, data: { withdrawnAt } })
  await tx.executorCodingSessionCloseRequest.createMany({ data: [{
    executorId, ownerKey, sessionId, reason: 'ticket_left_flow', createdAt: withdrawnAt,
  }], skipDuplicates: true })
  // Refresh an older pending close instead of treating a pre-start inventory
  // as proof of shutdown. Repeated receipts never move the withdrawal fence.
  const live = await tx.devTicketWriter.findUniqueOrThrow({ where: { id: commandId } })
  if (live.withdrawnAt) await tx.executorCodingSessionCloseRequest.updateMany({
    where: { executorId, ownerKey, sessionId, resolvedAt: null, reason: 'ticket_left_flow',
      createdAt: { lt: live.withdrawnAt } },
    data: { createdAt: live.withdrawnAt, confirmingAt: null, lastOfferedAt: null },
  })
}
