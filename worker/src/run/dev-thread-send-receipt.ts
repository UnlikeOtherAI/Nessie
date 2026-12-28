import type { DevThreadLink, Prisma, PrismaClient } from '@prisma/client'
import { DevT3Refusal, t3State, type DevT3Client } from '@nessie/mcp-manage'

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

/** T3 refuses a message to a session that is gone, and also while a session asks a question. Only the first
 * ends the assignment. A session that asks still holds the ticket's work: it stays open, the message is dropped. */
export async function settleRefusedSend(db: PrismaClient, client: Pick<DevT3Client, 'read'>,
  refusal: DevT3Refusal, link: DevThreadLink, requestKey: string): Promise<Error> {
  const page = refusal.code === 'thread_not_found' ? null
    : await client.read(link.threadId!, { limit: 1 }, 50).catch((error: unknown) => {
      if (error instanceof DevT3Refusal) return null
      // T3 refused the message, so nothing is in flight. The next call reads the session again.
      return undefined
    })
  const ended = page === null || !!page && !page.thread.movedTo && (page.thread.archived || page.thread.settled)
  await db.$transaction(async tx => {
    const cleared = await tx.devTicketWriter.updateMany({
      where: { id: link.id, releasedAt: null, pendingTurn: requestKey },
      data: { pendingTurn: null, pendingDigest: null, ...(ended ? { withdrawnAt: new Date() } : {}) } })
    if (cleared.count && !ended) await tx.devThreadLink.updateMany({ where: { id: link.id, state: 'starting' },
      data: { state: page?.thread.pendingRequestCount ? 'waiting' : page ? t3State(page.thread.status) : link.state } })
  })
  if (ended) return refusal
  if (page?.thread.movedTo) return new Error('Nothing was sent. Read the moved session before continuing.')
  return new Error(page?.thread.pendingRequestCount
    ? 'Nothing was sent. The session has asked a question and is still open. Use dev_thread_coordinate status, then question and decide '
      + 'or escalate. Never interrupt or replace a writer to bypass a pending request.'
    : 'Nothing was sent. T3 Code did not take the message, but the session is still open. '
      + 'Read it with dev_thread_read, then send the message again.')
}
