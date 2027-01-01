import type { Prisma } from '@prisma/client'
import type { TicketWorkSeamOutcome } from './ticket-work-seam.js'
import { activeTicketTurn, t3WorkInFlight, type DevT3Client, type ticketTimeline } from '@nessie/mcp-manage'
import type { TicketWorkspace } from '../run/dev-ticket-workspace.js'
import type { TicketWriter } from '../run/dev-ticket-writer.js'
import { goalAllowsTicketWake } from './ticket-work-eligibility.js'

// The caller holds the ticket wake locks for both result and PR notices.
export async function allowsAdvisoryWake(tx: Prisma.TransactionClient, workId: string) {
  const work = await tx.agentTicketWork.findUniqueOrThrow({ where: { id: workId },
    select: { status: true, goalMetadata: true } })
  return goalAllowsTicketWake(workId, work.status, work.goalMetadata)
}

// T3 reports links for the entire thread. Only prompt a lookup on a visible,
// current writer. The publisher still has to verify the PR and pushed head.
export async function hasUnlinkedPull(writer: TicketWriter, route: TicketWorkspace,
  page: Awaited<ReturnType<typeof ticketTimeline>>, client: DevT3Client, alreadySent: () => Promise<boolean>) {
  const { thread } = page
  if (route.isolation !== 'stock' || writer.workUnitId || writer.pendingTurn || writer.prNumber
    || page.hasMore || thread.latestRunId !== writer.lastRunId || !activeTicketTurn(page, writer.lastRunId)
    || thread.readOnly || !thread.worktreePath || thread.branch !== writer.branch
    || thread.model !== writer.intent.choice.model || thread.providerInstanceId !== writer.intent.provider) return false
  let pulls = thread.pullRequests
  // T3 cursor reads can omit all PR details. Only refresh the header for an
  // eligible writer. Never replace the activity page, cursor or authority.
  if (thread.pullRequestCount && !pulls?.length) {
    if (await alreadySent()) return false
    const fresh = await client.read(thread.threadId, { limit: 1 }, 50, 4000).catch(() => null)
    if (!fresh || fresh.hasMore) return false
    const next = fresh.thread
    if (next.threadId !== thread.threadId || next.projectId !== thread.projectId
      || next.latestRunId !== writer.lastRunId || next.activeRunId !== writer.lastRunId
      || next.archived || next.settled || next.movedTo || next.readOnly
      || next.worktreePath !== thread.worktreePath || next.branch !== thread.branch
      || next.providerInstanceId !== thread.providerInstanceId || next.model !== thread.model
      || next.pullRequestCount !== thread.pullRequestCount) return false
    pulls = next.pullRequests
  }
  if (thread.pullRequestCount != null && pulls?.length !== thread.pullRequestCount) return false
  const open = pulls?.filter(pull => pull.state === 'open')
  if (open?.length !== 1) return false
  const { host, repository, provider } = route.repository
  const prefix = ('https://' + host + '/' + repository + (provider === 'github' ? '/pull/' : '/pulls/')).toLowerCase()
  const url = open[0]!.url.toLowerCase()
  return url.startsWith(prefix) && /^[1-9][0-9]*$/.test(url.slice(prefix.length))
}

// A result can be ready before T3 removes its requests. This is only a prompt
// to inspect evidence. Leave the final turn receipt and all busy checks alone.
export async function pendingResultKey(tx: Prisma.TransactionClient, writer: TicketWriter,
  page: Awaited<ReturnType<typeof ticketTimeline>>) {
  const { thread } = page
  const runId = writer.lastRunId
  if (!runId || writer.pendingTurn || writer.workUnitId || page.hasMore || !page.latestTurnVisible
    || thread.latestRunId !== runId || thread.activeRunId !== null || thread.status !== 'completed'
    || thread.archived || thread.settled || thread.movedTo || thread.readOnly || !thread.pendingRequestCount
    || t3WorkInFlight(thread) || !page.recentRuns?.some(r => r.runId === runId && r.status === 'completed')) return
  // The active-turn queue closes when the writer returns. Include rows closed
  // by an earlier poll, but never infer a question from another turn's count.
  const recorded = await tx.devTicketWriter.findFirst({
    where: { id: writer.id, workId: writer.workId, generation: writer.generation,
      lastRunId: runId, pendingTurn: null, OR: [{ lastWake: null }, { lastWake: { not: runId } }],
      coordination: { some: { runId, generation: writer.generation, kind: 'question',
        requestId: { not: null }, status: 'closed' } } },
    select: { id: true },
  })
  if (recorded) return 'pending-result:' + runId
}

type Observation = {
  id: string
  unresolved: boolean
  child: boolean
  approval: boolean
  quiet: boolean
  finished?: string
  moved: boolean
  active: boolean
  pull: boolean
  onlyPull: boolean
  pendingResult?: boolean
}

export function describeThreadWake({ id, unresolved, child, approval, quiet, finished, moved, active, pull,
  onlyPull, pendingResult }: Observation) {
  const checkPull = 'Read session ' + id + ' with dev_thread_read. Verify the open PR on the reserved branch '
    + 'and current head. Use dev_thread_publish with pullRequestUrl and head to link it for checks and review. '
    + 'Leave the writer running. This grants no merge or approval permission.'
  if (onlyPull) return { summary: 'Check an unlinked pull request', text: checkPull }
  if (pendingResult) return {
    summary: 'A writer returned with requests still pending',
    text: `Read the result of session ${id} with dev_thread_read. Check the ticket, PR and review evidence. `
      + 'Continue independent verification within the brief. A closed question in Nessie can still be pending in T3. '
      + 'Pending requests still block settlement. Do not bypass decisions, repeat private notices or restart the writer.',
  }
  const notice = {
    summary: unresolved ? 'Verify a moved T3 session' : child ? 'A T3 subagent needs approval'
      : approval ? 'T3 Code needs approval' : quiet ? 'T3 Code has been quiet' : finished ? 'T3 Code ended a turn' : 'T3 Code needs an answer',
    text: unresolved ? `Inspect session ${id} with dev_thread_read and imports:true. Check work and access. `
      + 'Relink only a verified idle copy. Never replace a busy or uncertain writer. Check merges separately.'
      : child ? `A subagent of session ${id} needs approval. Check the parent for other requests too. `
      + 'Check dev_thread_read. An empty parent queue does not clear a child approval. '
      + 'Check privateCardDelivered in dev_thread_coordinate status for the owner notice on this turn. '
      + 'Do not send another notice, bypass permissions or restart the writer.'
      : approval ? `Session ${id} needs approval. Check dev_thread_coordinate status for private delivery. `
      + 'Do not duplicate the owner notice or bypass a permission. Continue other available work.'
      : quiet ? `Session ${id} has shown no activity for at least 15 minutes. Check dev_thread_read once. `
      + 'Leave running builds, tests or delegated work alone. Steer the same writer only if blocked. '
      + 'Do not start a second writer or schedule polling reminders.'
      : finished && moved
        ? `Session ${id} moved before a send was confirmed. Do not replay it. Check the ticket and PR `
        + 'against the current session, then continue only the missing work. Keep private turns private.'
      : finished ? `T3 Code reported ${finished} for a turn in session ${id}. Read the result with dev_thread_read. `
      + 'Check the evidence against the ticket and acceptance criteria before accepting any claim of completion. '
      + 'Use the same writer for repairs and resolve conflicts on its branch. When authorized, have it merge '
      + 'after checks and review pass. Verify the merge and required session receipts before Done.'
      : active ? `Check session ${id} with dev_thread_coordinate status, then question. `
      + 'Use decide for engineering and process choices within the approved brief. Otherwise use escalate. '
      + 'Never interrupt or replace a session to bypass a question, approval or secret.'
      : `T3 Code needs a person in session ${id}. Notify the responsible person privately with the session link. `
      + 'Never send credentials, grant approval or bypass a pending request.',
  }
  return pull ? { ...notice, text: notice.text + ' ' + checkPull } : notice
}

// A PR hint is advisory. Undo its kickoff and release just its newly inserted
// delivery key on failure. Keep the observation and private question routing.
export async function dispatchThreadWake(tx: Prisma.TransactionClient, deliveryId: string,
  onlyPull: boolean, wake: () => Promise<TicketWorkSeamOutcome>) {
  if (!onlyPull) {
    if ((await wake()).outcome === 'refused') throw new Error('Ticket work changed during T3 notification')
    return true
  }
  await tx.$executeRaw`SAVEPOINT ticket_pull_hint`
  let sent = false
  try {
    sent = (await wake()).outcome !== 'refused'
  } catch {
    console.warn('[worker.dev-thread] unlinked PR wake deferred', { deliveryId })
  }
  if (!sent) {
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT ticket_pull_hint`
    await tx.agentTriggerDelivery.delete({ where: { id: deliveryId } })
  }
  await tx.$executeRaw`RELEASE SAVEPOINT ticket_pull_hint`
  return sent
}
