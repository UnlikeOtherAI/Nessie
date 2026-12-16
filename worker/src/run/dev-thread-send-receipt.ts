import type { Prisma } from '@prisma/client'
import { t3State, type DevT3Client } from '@nessie/mcp-manage'

export type DevThreadSendReceipt = Awaited<ReturnType<DevT3Client['send']>>

/** Store the exact accepted turn, even if authority changes with a command in flight.
 * Concurrent responses with the same key settle to the first durable receipt. */
export async function settleDevThreadSend(tx: Prisma.TransactionClient, input: {
  writerId: string; requestKey: string; digest: string; pendingDigest?: string; sent: DevThreadSendReceipt
  receipt?: Prisma.InputJsonValue; allowRetiredReceipt?: boolean
}) {
  const { writerId, requestKey, digest, sent } = input
  const expectedPending = input.pendingDigest ?? digest
  const receipt = input.receipt ?? sent
  const changed = await tx.$executeRaw`UPDATE dev_ticket_writers SET last_run_id = ${sent.runId}, observed = NULL,
    pending_turn = NULL, pending_digest = NULL WHERE id = ${writerId}::uuid
    AND pending_turn = ${requestKey}::uuid AND pending_digest = ${expectedPending} AND released_at IS NULL`
  if (!changed) {
    const prior = await tx.devTicketTurn.findUnique({ where: { writerId_requestKey: { writerId, requestKey } } })
    if (prior?.digest === digest && prior.runId === sent.runId) return
    if (!prior && input.allowRetiredReceipt && await tx.devTicketWriter.count({ where: {
      id: writerId, sessionId: sent.threadId, OR: [{ releasedAt: { not: null } }, { withdrawnAt: { not: null } }],
    } })) {
      await tx.devTicketTurn.create({ data: { writerId, requestKey, digest, runId: sent.runId, receipt } })
      return
    }
    throw new Error('T3 turn changed.')
  }
  await tx.devTicketTurn.create({ data: { writerId, requestKey, digest, runId: sent.runId, receipt } })
  await tx.devThreadLink.update({ where: { id: writerId }, data: { state: t3State(sent.status),
    turnKey: requestKey, pauseAttemptAt: null, pauseDeliveredAt: null } })
}
