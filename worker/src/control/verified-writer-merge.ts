import type { DevThreadLink, Prisma } from '@prisma/client'
import type { TicketWriter } from '../run/dev-ticket-writer.js'
import { writerPullRequestUrl } from '../run/repository-feedback-changes.js'
import { deliveryReceipt } from '../run/ticket-work-delivery.js'
import { stateSchema } from './repository-feedback-records.js'

// A completed poll leaves its token on the row. It fences late replies, it
// isn't a lock. Take the writer lock after the ticket fence, recheck the
// receipt (including the outbox), then invalidate the poll in the same
// transaction as the decision. Never discard feedback or mint a receipt.
export async function lockMergedWriterTarget(tx: Prisma.TransactionClient, writer: TicketWriter,
  link: DevThreadLink, imported = false) {
  const [locked] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM dev_ticket_writers WHERE id = ${writer.id}::uuid AND work_id = ${writer.workId}::uuid
      AND pr_head IS NOT DISTINCT FROM ${writer.prHead} AND publication IS NULL AND NOT no_work
    FOR NO KEY UPDATE`
  return locked ? mergedWriterTarget(tx, writer, link, imported) : undefined
}

export async function mergedWriterTarget(tx: Prisma.TransactionClient, writer: TicketWriter, link: DevThreadLink,
  imported = false) {
  const threadId = link.threadId
  if (!threadId || !writer.prNumber || writer.workUnitId || writer.pendingTurn || writer.publication) return
  const retired = Boolean(writer.releasedAt && writer.withdrawnAt)
  if (writer.id !== link.id || writer.sessionId !== threadId || writer.intent.environmentId !== link.environmentId
  || writer.intent.t3ProjectId !== link.remoteProjectId || writer.teamId !== link.teamId
  || writer.organizationId !== link.organizationId || writer.projectId !== link.projectId
  || writer.taskId !== link.taskId || writer.agentId !== link.agentId) return

  const row = await tx.devTicketWriter.findFirst({ where: { id: writer.id, pendingTurn: null,
    releasedAt: retired ? { not: null } : null, withdrawnAt: retired ? { not: null } : null,
    sessionId: threadId, prNumber: writer.prNumber, lastRunId: writer.lastRunId },
    select: { feedbackState: true } })
  const state = stateSchema.safeParse(row?.feedbackState).data
  if (!state?.mergeWake || (state.settledMerge === state.mergeWake) !== imported || state.outbox
    || state.status !== 'confirmed' || state.snapshot?.state !== 'merged'
    || state.snapshot.mergeCommit !== state.mergeWake) return
  const work = await tx.agentTicketWork.findFirst({ where: { id: writer.workId, status: 'active', endedAt: null,
    taskId: writer.taskId, projectId: writer.projectId, agentId: writer.agentId, lastPrState: 'MERGED',
    pullRequestUrl: writerPullRequestUrl(writer) }, select: { deliveryReceipt: true, triggerId: true } })
  const gate = deliveryReceipt.parse(work?.deliveryReceipt ?? {})
  if (work?.triggerId && !gate.hold && !gate.deliveryPolicy) {
    return { triggerId: work.triggerId, sha: state.mergeWake, head: state.snapshot.head }
  }
}
