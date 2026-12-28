import type { DevThreadLink, Prisma } from '@prisma/client'
import { lockT3PhysicalThread } from '@nessie/executor-manage'
import { mergedWriterTarget } from '../control/verified-writer-merge.js'
import { goalAllowsTicketWake } from '../control/ticket-work-run.js'
import { projectTurn } from './dev-ticket-follow.js'
import { idlePage, identity, importReference, pullLinks, type Page } from './dev-ticket-import-proof.js'
import { verifiedTicketMerge } from './dev-ticket-linked-pulls.js'
import { publisher } from './dev-ticket-pull-request.js'
import { currentWriter, type TicketWriter } from './dev-ticket-writer.js'
import { digest, type WorkspaceReader } from './dev-ticket-workspace.js'
import { writerPullRequestUrl } from './repository-feedback-changes.js'
import { deliveryReceipt } from './ticket-work-delivery.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

const refused = () => new Error('Confirm the idle ticket session, its single merged PR and final head again.')

// A personal assignment is never taken over. Only the active ticket run can
// reconcile the session the assigned person started for their own ticket.
export async function reconciliationWork(tx: Prisma.TransactionClient, writer: TicketWriter) {
  const { taskId, agentId, organizationId, projectId } = writer
  const work = await tx.agentTicketWork.findFirst({ where: {
    id: writer.workId, taskId, agentId, organizationId, projectId, status: 'active', endedAt: null,
    task: { status: { in: ['in_progress', 'review'] } },
    trigger: { is: { status: 'active', enabled: true, retiredAt: null, agentId, type: 'ticket_changed' } },
  }, select: { id: true, status: true, goalMetadata: true, deliveryReceipt: true, triggerId: true,
    awaitingAnswerAt: true, startedByUserId: true,
    task: { select: { assigneeAgentId: true, assigneeUserId: true } } } })
  if (!work || !goalAllowsTicketWake(work.id, work.status, work.goalMetadata)) return
  const { assigneeAgentId, assigneeUserId } = work.task
  if (assigneeUserId ? assigneeUserId !== work.startedByUserId || assigneeAgentId : assigneeAgentId !== agentId) return
  const receipt = deliveryReceipt.parse(work.deliveryReceipt ?? {})
  if (receipt.hold || receipt.deliveryPolicy || receipt.consent || receipt.approval || receipt.merge) return
  return work
}

export async function canRecordMerge(tx: Prisma.TransactionClient, writer: TicketWriter) {
  const work = await reconciliationWork(tx, writer)
  return work && !work.awaitingAnswerAt ? work.triggerId : undefined
}

export const movedTurn = (writer: TicketWriter) => Boolean(writer.lastRunId
  && (writer.intent.unconfirmedMoveRun === writer.lastRunId || writer.intent.resumedRun === writer.lastRunId))

// A move that overtook a send provides identity, never permission to close a
// private turn. Bind a separate ticket-agent decision to that exact observation.
export const moveSettlement = (writer: TicketWriter, link: DevThreadLink, page: Page, number: number,
  head: string, merge: string) => digest(['move-settlement:1', writer.id, writer.workId, writer.assignmentRevision,
    writer.generation, writer.intent.grant, writer.intent.policy, link.credentialDigest,
    identity(page.thread), pullLinks(page.thread), number, head, merge])

// A writer can finish and its PR can merge while a Computer is offline. The
// ordinary publish operation requires an open branch and can create a PR.
// This recovery uses GET only, including when the branch has been removed.
export async function recordTicketMerge(ctx: BuiltinToolRuntimeContext, writer: TicketWriter, link: DevThreadLink,
  input: { pullRequestUrl: string; head: string; settlementRef?: string }, routes: WorkspaceReader,
  read: () => Promise<Page>,
  revalidate: () => Promise<void>, host = publisher) {
  const db = ctx.prisma
  const route = await currentWriter(db, writer, link, routes)
  const linked = writer.prNumber
  if (writer.workUnitId || (linked && !movedTurn(writer))
    || writer.publication || writer.pendingTurn || !writer.lastRunId
    || !link.threadId || link.role !== 'implementer' || route.isolation !== 'stock'
    || !await canRecordMerge(db, writer)) {
    throw refused()
  }
  const runId = writer.lastRunId
  const threadId = link.threadId
  const page = await read()
  const { thread } = page
  const links = thread.pullRequests ?? []
  if (!idlePage(page) || thread.settled || thread.latestRunId !== runId || thread.threadId !== threadId
    || thread.projectId !== writer.intent.t3ProjectId || thread.branch !== writer.branch
    || thread.worktreePath !== writer.worktree || thread.model !== writer.intent.choice.model
    || thread.providerInstanceId !== writer.intent.provider || (!linked && !links.length)) throw refused()
  const { number, snapshot, mergeCommit, liveName } = await verifiedTicketMerge(writer, links,
    await host(route), input.head)
  const url = writerPullRequestUrl({ ...writer, prNumber: number })
  const liveUrl = 'https://' + writer.intent.repository.host + '/' + liveName + '/pull/' + number
  if (![url, liveUrl].some(u => u.toLowerCase() === input.pullRequestUrl.toLowerCase())) throw refused()
  await revalidate()
  const result = await db.$transaction(async tx => {
    await lockT3PhysicalThread(tx, threadId)
    await currentWriter(tx, writer, link, routes, true)
    const triggerId = await canRecordMerge(tx, writer)
    if (!triggerId || !await tx.run.count({ where: { id: ctx.run.id, agentId: writer.agentId, status: 'running',
      ticketWorkId: writer.workId, triggerId } })) throw refused()
    const fresh = await read()
    const now = fresh.thread
    if (!idlePage(fresh) || now.settled || identity(now) !== identity(thread) || pullLinks(now) !== pullLinks(thread)) {
      throw refused()
    }
    const visible = await projectTurn(tx, writer)
    if (linked) {
      const prior = await mergedWriterTarget(tx, writer, link)
      if (visible || prior?.sha !== mergeCommit || prior.head !== input.head || prior.triggerId !== triggerId) {
        throw refused()
      }
    }
    const selected = !visible && movedTurn(writer)
      ? moveSettlement(writer, link, fresh, number, input.head, mergeCommit) : undefined
    if (input.settlementRef && (!selected || input.settlementRef !== importReference(selected))) throw refused()
    if (selected && !input.settlementRef) return { settlementRef: importReference(selected),
      recorded: false, state: 'merged', head: input.head, number, published: false, reviewCarried: false,
      notice: 'T3 confirmed the move. The last turn is withheld. Verify the merged work covers the ticket and '
        + 'no work is pending. Only then repeat this call with settlementRef to select this idle copy for settlement.' }
    if (linked) {
      if (!selected) throw refused()
      const pinned = await tx.$executeRaw`UPDATE dev_ticket_writers
        SET intent = intent || ${JSON.stringify({ approvedMoveSettlement: selected })}::jsonb
        WHERE id = ${writer.id}::uuid AND session_id = ${threadId} AND last_run_id = ${runId}
          AND pr_number = ${number} AND pr_head IS NOT DISTINCT FROM ${writer.prHead}
          AND feedback_state#>>'{snapshot,head}' = ${input.head} AND feedback_state->>'mergeWake' = ${mergeCommit}
          AND feedback_state->>'settledMerge' IS NULL AND feedback_state->>'outbox' IS NULL
          AND feedback_claim IS NULL AND pending_turn IS NULL AND publication IS NULL
          AND withdrawn_at IS NULL AND released_at IS NULL`
      if (pinned !== 1) throw refused()
      return { recorded: true, state: 'merged', number, head: input.head, mergeCommit, published: false,
        reviewCarried: false, notice: 'Selection recorded. Verify the settlement receipt and acceptance evidence.' }
    }
    await storeVerifiedMerge(tx, writer, url, { number, snapshot, mergeCommit }, selected)
    return { recorded: true, state: 'merged', pullRequestUrl: url, number, head: input.head, mergeCommit,
      published: false, reviewCarried: false, notice: visible || selected
        ? 'Check the settlement receipt, tests, reviews and ticket Evals.'
        : 'Merge recorded. A private turn prevents automatic settlement. Verify its outcome with the owner once.' }
  }, { timeout: 30_000 })
  return { sessionId: writer.id, ...result }
}

export async function storeVerifiedMerge(tx: Prisma.TransactionClient, writer: TicketWriter, url: string,
  { number, snapshot, mergeCommit }: Pick<Awaited<ReturnType<typeof verifiedTicketMerge>>,
    'number' | 'snapshot' | 'mergeCommit'>, selected?: string) {
  const { lastRunId: runId, sessionId: threadId } = writer
  if (!threadId || !runId) throw refused()
  // The agent handling this merge is already awake. No synthetic review,
  // test, board transition, approval, or settlement receipt is created.
  const evidence = { status: 'confirmed', snapshot, mergeWake: mergeCommit }
  const recorded = await tx.$executeRaw`UPDATE dev_ticket_writers
    SET pr_number = ${number}, pr_head = ${snapshot.head}, checked_at = NULL,
      feedback_state = ${JSON.stringify(evidence)}::jsonb,
      intent = intent || ${JSON.stringify({ recoveredMergeRun: runId, approvedMoveSettlement: selected })}::jsonb
    WHERE id = ${writer.id}::uuid AND pr_number IS NULL AND publication IS NULL
      AND pending_turn IS NULL AND released_at IS NULL AND withdrawn_at IS NULL
      AND session_id = ${threadId} AND last_run_id = ${runId}
      AND feedback_claim IS NULL AND (feedback_state IS NULL OR feedback_state = '{}'::jsonb)`
  if (!recorded) throw refused()
  const work = await tx.agentTicketWork.updateMany({ where: { id: writer.workId, pullRequestUrl: null },
    data: { pullRequestUrl: url, lastPrState: 'MERGED', prSeenAt: new Date() } })
  if (!work.count) throw refused()
}
