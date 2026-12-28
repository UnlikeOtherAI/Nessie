import type { DevThreadLink, Prisma } from '@prisma/client'
import { lockT3PhysicalThread } from '@nessie/executor-manage'
import { lockGoal } from '@nessie/team-admin'
import { goalAllowsTicketWake } from '../control/ticket-work-run.js'
import { idle, identity, pullLinks, type Page } from './dev-ticket-import-proof.js'
import { checkTicketPulls } from './dev-ticket-linked-pulls.js'
import { publisher } from './dev-ticket-pull-request.js'
import { currentWriter, type TicketWriter } from './dev-ticket-writer.js'
import type { WorkspaceReader } from './dev-ticket-workspace.js'
import { writerPullRequestUrl } from './repository-feedback-changes.js'
import { deliveryReceipt } from './ticket-work-delivery.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

const refused = () => new Error('Confirm the idle ticket session, its single merged PR and final head again.')

// A personal assignment is never taken over. Only the active ticket run can
// reconcile the session the assigned person started for their own ticket.
export async function canRecordMerge(tx: Prisma.TransactionClient, writer: TicketWriter) {
  const { taskId, agentId, organizationId, projectId } = writer
  const work = await tx.agentTicketWork.findFirst({ where: {
    id: writer.workId, taskId, agentId, organizationId, projectId, status: 'active', endedAt: null,
    awaitingAnswerAt: null, task: { status: { in: ['in_progress', 'review'] } },
    trigger: { is: { status: 'active', enabled: true, retiredAt: null, agentId, type: 'ticket_changed' } },
  }, select: { id: true, status: true, goalMetadata: true, deliveryReceipt: true, triggerId: true,
    startedByUserId: true, task: { select: { assigneeAgentId: true, assigneeUserId: true } } } })
  if (!work || !goalAllowsTicketWake(work.id, work.status, work.goalMetadata)) return
  const { assigneeAgentId, assigneeUserId } = work.task
  if (assigneeUserId ? assigneeUserId !== work.startedByUserId || assigneeAgentId : assigneeAgentId !== agentId) return
  const receipt = deliveryReceipt.parse(work.deliveryReceipt ?? {})
  if (receipt.hold || receipt.deliveryPolicy || receipt.consent || receipt.approval || receipt.merge) return
  return work.triggerId
}

// A writer can finish and its PR can merge while a Computer is offline. The
// ordinary publish operation requires an open branch and can create a PR.
// This recovery uses GET only, including when the branch has been removed.
export async function recordTicketMerge(ctx: BuiltinToolRuntimeContext, writer: TicketWriter, link: DevThreadLink,
  input: { pullRequestUrl: string; head: string }, routes: WorkspaceReader, read: () => Promise<Page>,
  revalidate: () => Promise<void>, host = publisher) {
  const db = ctx.prisma
  const route = await currentWriter(db, writer, link, routes)
  if (writer.workUnitId || writer.prNumber || writer.publication || writer.pendingTurn || !writer.lastRunId
    || !link.threadId || link.role !== 'implementer' || route.isolation !== 'stock'
    || !await canRecordMerge(db, writer)) {
    throw refused()
  }
  const runId = writer.lastRunId
  const threadId = link.threadId
  const { thread } = await read()
  const links = thread.pullRequests ?? []
  if (!idle(thread) || thread.settled || thread.latestRunId !== runId || thread.threadId !== threadId
    || thread.projectId !== writer.intent.t3ProjectId || thread.branch !== writer.branch
    || thread.worktreePath !== writer.worktree || thread.model !== writer.intent.choice.model
    || thread.providerInstanceId !== writer.intent.provider || links.length !== 1) throw refused()
  const { closed } = await checkTicketPulls(writer, links, await host(route))
  const found = closed[0]
  if (!found || found.snapshot.head !== input.head) throw refused()
  const { number, snapshot, mergeCommit } = found
  const url = writerPullRequestUrl({ ...writer, prNumber: number })
  if (![url, links[0]!.url].some(u => u.toLowerCase() === input.pullRequestUrl.toLowerCase())) throw refused()
  await revalidate()
  await db.$transaction(async tx => {
    await lockGoal(tx, { kind: 'ticket_work', id: writer.workId })
    await lockT3PhysicalThread(tx, threadId)
    await currentWriter(tx, writer, link, routes, true)
    const triggerId = await canRecordMerge(tx, writer)
    if (!triggerId || !await tx.run.count({ where: { id: ctx.run.id, agentId: writer.agentId, status: 'running',
      ticketWorkId: writer.workId, triggerId } })) throw refused()
    const { thread: now } = await read()
    if (!idle(now) || now.settled || identity(now) !== identity(thread) || pullLinks(now) !== pullLinks(thread)) {
      throw refused()
    }
    // The agent handling this merge is already awake. No synthetic review,
    // test, board transition, approval, or settlement receipt is created.
    const evidence = { status: 'confirmed', snapshot, mergeWake: mergeCommit }
    const recorded = await tx.$executeRaw`UPDATE dev_ticket_writers
      SET pr_number = ${number}, pr_head = ${input.head}, checked_at = NULL,
        feedback_state = ${JSON.stringify(evidence)}::jsonb,
        intent = intent || jsonb_build_object('recoveredMergeRun', ${runId}::text)
      WHERE id = ${writer.id}::uuid AND pr_number IS NULL AND publication IS NULL
        AND pending_turn IS NULL AND released_at IS NULL AND withdrawn_at IS NULL
        AND session_id = ${threadId} AND last_run_id = ${runId}
        AND feedback_claim IS NULL AND (feedback_state IS NULL OR feedback_state = '{}'::jsonb)`
    if (!recorded) throw refused()
    const work = await tx.agentTicketWork.updateMany({ where: { id: writer.workId, pullRequestUrl: null },
      data: { pullRequestUrl: url, lastPrState: 'MERGED', prSeenAt: new Date() } })
    if (!work.count) throw refused()
  }, { timeout: 30_000 })
  return { sessionId: writer.id, state: 'merged', pullRequestUrl: url, number, head: input.head, mergeCommit,
    published: false, reviewCarried: false, notice: 'Check the settlement receipt, tests, reviews and ticket Evals.' }
}
