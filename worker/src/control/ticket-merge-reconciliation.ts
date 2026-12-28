import { projectTurn } from '../run/dev-ticket-follow.js'
import { canRecordMerge, moveSettlement } from '../run/dev-ticket-record-merge.js'
import { identity, idlePage, pendingRun, pullLinks } from '../run/dev-ticket-import-proof.js'
import { publisher } from '../run/dev-ticket-pull-request.js'
import { verifyRecoveredBranch } from '../run/dev-ticket-linked-pulls.js'
import { settlementBeforeDone } from './ticket-session-check.js'
import { physicalT3OrganizePolicy } from '@nessie/executor-manage'
import { t3TurnBusy, type devT3Connection, type SecretResolver } from '@nessie/mcp-manage'
import type { DevThreadLink, PrismaClient, Prisma } from '@prisma/client'
import { currentWorkspace, currentWriter, endedWriter, type TicketWriter } from '../run/dev-ticket-writer.js'
import type { RepositoryFeedbackSnapshot } from '../run/repository-feedback-read.js'
import { writerPullRequestUrl } from '../run/repository-feedback-changes.js'
import { deliveryReceipt, wakeTicketNow } from '../run/ticket-work-delivery.js'
import { goalAllowsTicketWake } from './ticket-work-run.js'
import type { WorkspaceReader } from '../run/dev-ticket-workspace.js'
import { stateSchema, type FeedbackState } from './repository-feedback-records.js'

/** A pending ticket comment blocks automatic sends to the writer, but a new conflict
 * still needs a decision from the ticket agent. Never treat it as a human answer. */
export async function wakeForBlockedConflict(tx: Prisma.TransactionClient, writer: TicketWriter,
  snapshot: RepositoryFeedbackSnapshot, state: FeedbackState) {
  if (writer.workUnitId || snapshot.state !== 'open' || snapshot.conflicts !== 'present') return
  const key = snapshot.head + '/' + snapshot.base
  if (state.conflictWake === key) return
  const work = await tx.agentTicketWork.findFirst({ where: { id: writer.workId, taskId: writer.taskId,
    agentId: writer.agentId, projectId: writer.projectId, organizationId: writer.organizationId,
    endedAt: null, status: 'active', awaitingAnswerAt: { not: null }, pullRequestUrl: writerPullRequestUrl(writer),
    task: { status: { in: ['in_progress', 'review'] } },
  }, select: { id: true, threadId: true, deliveryReceipt: true, status: true, goalMetadata: true } })
  if (!work || deliveryReceipt.parse(work.deliveryReceipt ?? {}).hold
    || !goalAllowsTicketWake(work.id, work.status, work.goalMetadata)) return
  await wakeTicketNow(tx, work, writer.agentId, null, 'PR #' + writer.prNumber + ' now has conflicts. Review the open '
    + 'question. If the brief permits, have the existing writer update its own branch, push, retest and review. '
    + 'Keep human decisions and merge restrictions in force.')
  state.conflictWake = key
}

/** Called under the feedback and work locks after the host verified the repository, PR, refs and marker.
 * The author of the merge and the availability of the original T3 transcript are immaterial. */
export async function reconcileMergedTicket(tx: Prisma.TransactionClient, writer: TicketWriter,
  snapshot: RepositoryFeedbackSnapshot, state: FeedbackState) {
  const sha = snapshot.mergeCommit
  if (writer.workUnitId || snapshot.state !== 'merged' || !sha || state.mergeWake === sha) return
  const { organizationId, projectId, teamId, agentId, taskId } = writer
  const work = await tx.agentTicketWork.findFirst({ where: {
    id: writer.workId, organizationId, projectId, agentId, taskId, endedAt: null, status: 'active',
    pullRequestUrl: writerPullRequestUrl(writer), agent: { deletedAt: null },
    trigger: { enabled: true, status: 'active', type: 'ticket_changed', agentId },
    task: { archivedAt: null, projectId, assigneeAgentId: agentId, assignmentRevision: writer.assignmentRevision,
      startGeneration: writer.generation, status: { in: ['in_progress', 'review'] } },
  }, select: { id: true, threadId: true, deliveryReceipt: true, goalMetadata: true, status: true } })
  if (!work || !goalAllowsTicketWake(work.id, work.status, work.goalMetadata)) return
  const gate = deliveryReceipt.parse(work.deliveryReceipt ?? {})
  const counts = Object.values(snapshot.checks).map(check => check.state)
  const repo = writer.intent.repository
  const note = 'Verified PR #' + writer.prNumber + ' merged into ' + repo.base + ' at ' + sha + ' (head '
    + snapshot.head + '). ' + (counts.length ? counts.filter(s => s === 'passed').length + ' passing checks, '
    + counts.filter(s => s === 'failed').length + ' failing. ' : 'No checks confirmed. ')
    + (snapshot.incomplete.length ? 'Unverified sections: ' + snapshot.incomplete.join(', ') + '. ' : '')
    + (snapshot.followUps ?? []).map(pr => 'Also merged #' + pr.number + ' at ' + pr.mergeCommit + '. ').join('')
    + 'Use dev_thread_read with sessionId ' + writer.id + ' and mergedEvidence true for current base ancestry. '
    + 'Verify the landed change against the ticket and Evals, even if someone else merged it or the writer is gone. '
    + 'A missing transcript alone is no blocker. Reassess any open question. Record evidence, update the checklist '
    + 'and Evals. Respect holds and required review and live checks. ' + settlementBeforeDone + ' '
    + 'If a gap remains, name it and act on it. Do not poll the old session.'
  if (!gate.merge) await wakeTicketNow(tx, work, agentId, null, note)
  state.mergeWake = sha
  // Re-read sibling PRs against the new base on the next sweep. Preserve rate-limit deadlines and in-flight claims.
  await tx.$executeRaw`WITH siblings AS (
    SELECT id FROM dev_ticket_writers WHERE id <> ${writer.id}::uuid
      AND project_id = ${projectId}::uuid AND organization_id = ${organizationId}::uuid
      AND team_id = ${teamId}::uuid AND source = 't3' AND pr_number IS NOT NULL
      AND released_at IS NULL AND withdrawn_at IS NULL AND feedback_state #>> '{snapshot,state}' = 'open'
      AND intent #>> '{repository,host}' = ${repo.host}
      AND intent #>> '{repository,repositoryId}' = ${repo.repositoryId}
      AND intent #>> '{repository,base}' = ${repo.base}
      AND feedback_checked_at < now() - interval '1 minute' FOR UPDATE SKIP LOCKED
    ) UPDATE dev_ticket_writers SET feedback_checked_at = NULL FROM siblings
      WHERE dev_ticket_writers.id = siblings.id`
}

/** Settle only the idle, still-bound writer. A lost response is read back on the next sweep.
 * The usual archive/withdrawal path owns the final release, including outstanding delivery leases. */
export async function settleMergedWriter(db: PrismaClient, writer: TicketWriter, link: DevThreadLink,
  resolver: SecretResolver, connect: typeof devT3Connection, routes: WorkspaceReader, host = publisher) {
  const threadId = link.threadId
  if (!threadId) return false
  const retired = Boolean(writer.releasedAt && writer.withdrawnAt)
  const eligible = (tx: Prisma.TransactionClient) => mergedWriterTarget(tx, writer, link)
  const target = await eligible(db)
  if (!target) return false
  const { triggerId, sha } = target
  const { client, credentialDigest } = await connect(db, resolver, writer.organizationId,
    writer.intent.instanceId, triggerId)
  if (credentialDigest !== link.credentialDigest) return false
  return db.$transaction(async tx => {
    const all = await physicalT3OrganizePolicy(tx, { threadId, registrationId: link.environmentId,
      executorId: writer.machineId }, { lock: true, retiringWriterId: writer.id })
    const current = await eligible(tx)
    if (all.holds.length || current?.triggerId !== triggerId || current.sha !== sha) return false
    if (retired) {
      await endedWriter(tx, writer, link)
      await currentWorkspace(tx, writer, link, routes)
    } else await currentWriter(tx, writer, link, routes, true)
    const read = () => client.read(threadId, { limit: 1 }, 50, 4000)
    const page = await read()
    const { thread } = page
    if (pendingRun(page) || thread.movedTo || thread.projectId !== writer.intent.t3ProjectId || t3TurnBusy(thread)
      || thread.latestRunId !== writer.lastRunId || thread.branch !== writer.branch
      || !thread.worktreePath || thread.worktreePath !== writer.worktree) return false
    if (retired && !thread.archived) return false
    if ((writer.intent.recoveredMergeRun || writer.intent.resumedRun) && !thread.settled) {
      if (!writer.prNumber || !writer.prHead || !idlePage(page)
        || await canRecordMerge(tx, writer) !== triggerId) return false
      if (writer.intent.recoveredMergeRun && writer.intent.recoveredMergeRun !== thread.latestRunId) return false
      if (!await projectTurn(tx, writer) && (writer.intent.unconfirmedMoveRun !== thread.latestRunId
        || writer.intent.approvedMoveSettlement !== moveSettlement(writer, link, page,
          writer.prNumber, writer.prHead, sha))) return false
      const route = await currentWorkspace(tx, writer, link, routes)
      try {
        await verifyRecoveredBranch(writer, route, thread.pullRequests ?? [], host)
      } catch { return false }
      const fresh = await read()
      if (fresh.thread.settled || !idlePage(fresh) || identity(fresh.thread) !== identity(thread)
        || pullLinks(fresh.thread) !== pullLinks(thread)) return false
    }
    if (!thread.settled) await client.organizeThread(threadId, { action: 'settle' })
    const observed = await read()
    const after = observed.thread
    if (pendingRun(observed) || !after.settled || after.movedTo || t3TurnBusy(after)
      || after.latestRunId !== writer.lastRunId || after.projectId !== writer.intent.t3ProjectId) return false
    const recorded = await tx.$executeRaw`UPDATE dev_ticket_writers
      SET feedback_state = feedback_state || jsonb_build_object('settledMerge', ${sha}::text)
      WHERE id = ${writer.id}::uuid AND feedback_state->>'mergeWake' = ${sha}`
    if (!recorded || retired) return recorded === 1
    const changed = await tx.devTicketWriter.updateMany({ where: { id: writer.id, sessionId: threadId,
      pendingTurn: null, lastRunId: writer.lastRunId, withdrawnAt: null, releasedAt: null },
    data: { withdrawnAt: new Date(), checkedAt: null } })
    return changed.count === 1
  }, { timeout: 30_000 })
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
    return { triggerId: work.triggerId, sha: state.mergeWake }
  }
}
