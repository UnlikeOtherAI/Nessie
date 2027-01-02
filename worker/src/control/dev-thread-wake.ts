import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import type { TicketTriggerDeliveryPayload } from '@nessie/schemas'
import type { TicketWorkSeam, TicketWorkSeamOutcome, TicketWorkTrigger } from './ticket-work-seam.js'
import { activeTicketTurn, t3WorkInFlight, type DevT3Client, type ticketTimeline } from '@nessie/mcp-manage'
import { readGithubRepository } from '../run/dev-ticket-linked-pulls.js'
import { publisher } from '../run/dev-ticket-pull-request.js'
import type { TicketWorkspace } from '../run/dev-ticket-workspace.js'
import type { TicketWriter } from '../run/dev-ticket-writer.js'
import { goalAllowsTicketWake } from './ticket-work-eligibility.js'

// Check before probing, then recheck under the ticket wake locks before delivery.
export async function allowsAdvisoryWake(tx: Prisma.TransactionClient, workId: string) {
  const work = await tx.agentTicketWork.findUniqueOrThrow({ where: { id: workId },
    select: { status: true, goalMetadata: true } })
  return goalAllowsTicketWake(workId, work.status, work.goalMetadata)
}

type PullPage = Awaited<ReturnType<typeof ticketTimeline>>
type PullStatus = 'clear' | 'possible' | 'notify'

// T3 counts all links but lists only open PRs (up to five). Only an explicit
// zero rules out open PRs when a positive total comes without details.
export function pullStatus(t: PullPage['thread']): 'clear' | 'possible' {
  if (t.pullRequestCount === -1) return 'possible'
  return t.pullRequests?.length || (t.openPullRequestCount ?? t.pullRequestCount) ? 'possible' : 'clear'
}

// An already-linked single open PR on the active writer does not invalidate
// demonstrated progress or force hourly no-op wakes while the writer keeps working.
export function linkedOpenPullMatches(writer: Pick<TicketWriter, 'prNumber'>, t: PullPage['thread']): boolean {
  if (!writer.prNumber || t.pullRequestCount === -1 || t.openPullRequestCount === -1) return false
  if (t.openPullRequestCount != null && t.openPullRequestCount !== 1) return false
  if (t.pullRequests?.length) {
    const open = t.pullRequests.filter(pull => pull.state === 'open')
    return open.length === 1 && t.pullRequests.length === 1
      && open[0]!.url.toLowerCase().endsWith('/' + String(writer.prNumber))
  }
  return t.pullRequestCount === 1
}

// Per-sweep read-through cache. A restart or a different replica can only
// cause an extra read. Only fresh evidence may notify, and only Postgres
// knows whether the previous attempt actually committed. No URLs or text.
export function createTicketPullInspector(now = Date.now, openPublisher = publisher) {
  type Entry = { key: string; checkedAt: number; result: 'clear' | 'possible' | 'checkReceipt' | 'retry' }
  const cache = new Map<string, Entry>()
  return async (writer: TicketWriter, route: TicketWorkspace, page: PullPage, client: DevT3Client,
    canProbe: () => Promise<boolean>, delivered: () => Promise<boolean>): Promise<PullStatus> => {
    const { thread } = page
    if (thread.pullRequestCount === -1 || thread.openPullRequestCount === -1) return 'possible'
    if (route.isolation !== 'stock' || writer.workUnitId || writer.pendingTurn || writer.prNumber
      || page.hasMore || thread.latestRunId !== writer.lastRunId || !activeTicketTurn(page, writer.lastRunId)
      || thread.readOnly || !thread.worktreePath || thread.branch !== writer.branch
      || thread.model !== writer.intent.choice.model || thread.providerInstanceId !== writer.intent.provider) {
      return pullStatus(thread)
    }
    const needsHeader = !thread.pullRequests?.length && pullStatus(thread) !== 'clear'
    if (!needsHeader) {
      const direct = classifyPull(thread, route)
      if (direct !== 'checkName') {
        cache.delete(writer.id)
        return direct
      }
    }
    const key = JSON.stringify([writer.generation, writer.lastRunId, thread.projectId, thread.threadId,
      route.repository.repositoryId, needsHeader, thread.pullRequestCount, thread.openPullRequestCount])
    const recent = cache.get(writer.id)
    if (recent?.key === key) {
      const age = now() - recent.checkedAt
      if (age >= 0 && age < 60_000) {
        if (recent.result === 'clear' || recent.result === 'possible') return recent.result
        // A rejected wake needs fresh evidence for retry, just like a failed read.
        if (age < 20_000 || (recent.result === 'checkReceipt' && await delivered())) return 'possible'
      }
    }
    if (!await canProbe()) return 'possible'
    const header = needsHeader ? await probePull(thread, client) : thread
    const status = header && await inspectHeader(header, route, openPublisher, delivered)
    cache.delete(writer.id)
    if (cache.size >= 1024) cache.delete(cache.keys().next().value!)
    cache.set(writer.id, { key, checkedAt: now(), result: status === 'notify' ? 'checkReceipt' : status ?? 'retry' })
    return status ?? 'possible'
  }
}

// Never replace the activity page, cursor or authority with this read.
async function probePull(thread: PullPage['thread'], client: DevT3Client) {
  const fresh = await client.read(thread.threadId, { limit: 1 }, 50, 4000).catch(() => null)
  if (!fresh || fresh.hasMore || fresh.thread.openPullRequestCount === -1) return
  const next = fresh.thread
  if (next.threadId !== thread.threadId || next.projectId !== thread.projectId
    || next.latestRunId !== thread.latestRunId || next.activeRunId !== thread.activeRunId
    || next.archived || next.settled || next.movedTo || next.readOnly
    || next.worktreePath !== thread.worktreePath || next.branch !== thread.branch
    || next.providerInstanceId !== thread.providerInstanceId || next.model !== thread.model
    || next.pullRequestCount !== thread.pullRequestCount
    || (thread.openPullRequestCount != null && next.openPullRequestCount !== thread.openPullRequestCount)) return
  return next
}

// A GitHub transfer can leave the webhook registration under the old name.
// Never follow the supplied link. Read only the admitted numeric repository.
async function inspectHeader(thread: PullPage['thread'], route: TicketWorkspace, openPublisher: typeof publisher,
  delivered: () => Promise<boolean>): Promise<PullStatus | undefined> {
  const status = classifyPull(thread, route)
  if (status !== 'checkName') return status
  if (await delivered()) return 'possible'
  try {
    const request = await openPublisher(route, { maxReadBytes: 256 * 1024 })
    const live = await readGithubRepository(route.repository, request, AbortSignal.timeout(4000))
    return classifyPull(thread, route, live.full_name) === 'notify' ? 'notify' : 'possible'
  } catch {
    return undefined
  }
}

function classifyPull(thread: PullPage['thread'], route: TicketWorkspace,
  name = route.repository.repository): PullStatus | 'checkName' {
  const open = thread.pullRequests?.filter(pull => pull.state === 'open')
  if (open?.length !== 1 || thread.pullRequestCount === 0
    || (thread.openPullRequestCount != null && thread.openPullRequestCount !== 1)) return pullStatus(thread)
  const { host, provider } = route.repository
  const prefix = ('https://' + host + '/' + name + (provider === 'github' ? '/pull/' : '/pulls/')).toLowerCase()
  const url = open[0]!.url.toLowerCase()
  if (url.startsWith(prefix) && /^[1-9][0-9]*$/.test(url.slice(prefix.length))) return 'notify'
  return provider === 'github' && host === 'github.com'
    && /^https:\/\/github\.com\/[a-z0-9-]+\/[a-z0-9_.-]+\/pull\/[1-9][0-9]*$/.test(url) ? 'checkName' : 'possible'
}

// A result can be ready before T3 removes its requests. This is only a prompt
// to inspect evidence. Leave the final turn receipt and all busy checks alone.
export async function pendingResultKey(tx: Prisma.TransactionClient, writer: TicketWriter,
  page: Awaited<ReturnType<typeof ticketTimeline>>) {
  const { thread } = page
  const runId = writer.lastRunId
  if (!runId || writer.pendingTurn || page.hasMore || !page.latestTurnVisible
    || thread.latestRunId !== runId || thread.activeRunId !== null || thread.status !== 'completed'
    || thread.archived || thread.settled || thread.movedTo || thread.readOnly || !thread.pendingRequestCount
    || t3WorkInFlight(thread) || !page.recentRuns?.some(r => r.runId === runId && r.status === 'completed')) return
  const recorded = await tx.devTicketWriter.findFirst({
    where: { id: writer.id, workId: writer.workId, generation: writer.generation,
      lastRunId: runId, pendingTurn: null, OR: [{ lastWake: null }, { lastWake: { not: runId } }] },
    select: { id: true },
  })
  if (recorded) return 'pending-result:' + runId
}

type Observation = {
  id: string
  unresolved: boolean
  child: boolean
  approval: boolean
  secret?: boolean
  humanQuestion?: boolean
  pendingQuestion?: boolean
  quiet: boolean
  finished?: string
  stopWithPending?: boolean
  sessionLost?: string
  moved: boolean
  active: boolean
  pull: boolean
  onlyPull: boolean
  pendingResult?: boolean
}

export function describeThreadWake({ id, unresolved, child, approval, secret, humanQuestion, pendingQuestion, quiet,
  finished, stopWithPending, sessionLost, moved, active, pull, onlyPull, pendingResult }: Observation) {
  const checkPull = 'Read session ' + id + ' with dev_thread_read. Verify the open PR on the reserved branch '
    + 'and current head. Use dev_thread_publish with pullRequestUrl and head to link it for checks and review. '
    + 'Leave the writer running. This grants no merge or approval permission.'
  if (onlyPull) return { summary: 'Check an unlinked pull request', text: checkPull }
  if (sessionLost) return {
    summary: `T3 session stopped or became unavailable (${sessionLost})`,
    text: `Session ${id} stopped or lost its live T3 binding (${sessionLost}). Inspect session ${id} with `
      + 'dev_thread_read (and imports:true if moved) plus dev_machines and PR state before recovering or starting '
      + 'a replacement writer. Never bypass pending approvals, secrets or holds.',
  }
  if (pendingResult) return {
    summary: 'A writer returned with requests still pending',
    text: `Read the result of session ${id} with dev_thread_read. Check the ticket, PR and review evidence. `
      + 'Continue independent verification within the brief. A closed question in Nessie can still be pending in T3. '
      + 'Pending requests still block settlement. Do not bypass decisions, repeat private notices or restart the writer.',
  }
  const pendingGateDetail = child ? ' A subagent request is also pending.'
    : approval ? ' An approval request is also pending.'
    : secret ? ' A secret request is also pending.'
    : humanQuestion ? ' A human-routed question is also pending.'
    : pendingQuestion ? ' A pending question is also awaiting inspection.'
    : ''
  const notice = {
    summary: unresolved ? 'Verify a moved T3 session'
      : finished && stopWithPending ? 'T3 Code stopped with requests still pending'
      : child ? 'A T3 subagent needs attention'
      : approval ? 'T3 Code needs approval' : secret ? 'T3 Code needs a secret'
      : humanQuestion ? 'T3 Code asked a question routed to a person'
      : pendingQuestion ? 'T3 Code has a pending question'
      : quiet ? 'T3 Code has been quiet'
      : finished ? 'T3 Code ended a turn' : 'T3 Code needs an answer',
    text: unresolved ? `Inspect session ${id} with dev_thread_read and imports:true. Check work and access. `
      + 'Relink only a verified idle copy. Never replace a busy or uncertain writer. Check merges separately.'
      : finished && stopWithPending
        ? `T3 Code reported ${finished} for a turn in session ${id} while requests remain pending.${pendingGateDetail} `
        + `Read session ${id} with dev_thread_read and check dev_thread_coordinate status. Pending requests still `
        + 'block settlement. Do not bypass decisions, duplicate private notices or discard unverified work.'
      : child ? `A subagent of session ${id} needs approval or input. Check the parent for other requests too. `
      + 'Check dev_thread_read. An empty parent queue does not clear a child request. '
      + 'Check privateCardDelivered in dev_thread_coordinate status for the owner notice on this turn. '
      + 'Do not send another notice, bypass permissions or restart the writer.'
      : approval ? `Session ${id} needs approval. Check dev_thread_coordinate status for private delivery. `
      + 'Do not duplicate the owner notice or bypass a permission. Continue other available work.'
      : secret ? `Session ${id} needs a secret from a person. Check dev_thread_coordinate status for private delivery. `
      + 'Never supply credentials, duplicate the owner notice or bypass the request. Continue other available work.'
      : humanQuestion ? `Session ${id} asked a question routed to a person. Check dev_thread_coordinate status for `
      + 'its verdict and privateCardDelivered receipt. Do not duplicate the owner notice, quote hidden details or '
      + 'bypass the decision. Keep ticket status accurate and continue other available work.'
      : pendingQuestion ? `Session ${id} has a pending request awaiting classification or inspection. Check `
      + 'dev_thread_coordinate status and dev_thread_read; answer only if marked eligible engineering, '
      + 'otherwise respect the human gate.'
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

// Advisory wakes (PR hints and human-routed/protected observation notices) must never
// roll back the observation or private human decision routing on a paused Goal or wake error.
export async function dispatchThreadWake(tx: Prisma.TransactionClient, deliveryIds: readonly string[],
  preserveObservation: boolean, wake: () => Promise<TicketWorkSeamOutcome>) {
  if (!preserveObservation) {
    if ((await wake()).outcome === 'refused') throw new Error('Ticket work changed during T3 notification')
    return true
  }
  await tx.$executeRaw`SAVEPOINT ticket_advisory_wake`
  let sent = false
  try {
    sent = (await wake()).outcome !== 'refused'
  } catch {
    console.warn('[worker.dev-thread] advisory ticket wake deferred', { deliveryId: deliveryIds[0] })
  }
  if (!sent) {
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT ticket_advisory_wake`
    await tx.agentTriggerDelivery.deleteMany({ where: { id: { in: [...deliveryIds] } } })
  }
  await tx.$executeRaw`RELEASE SAVEPOINT ticket_advisory_wake`
  return sent
}

const isAdvisoryWakeKey = (key: string, pullKey: string) => key === pullKey
  || key.startsWith('human-question:')
  || key.startsWith('question-pending:')
  || key.startsWith('pending-request:')
  || key.startsWith('withheld-pending:')
  || key.startsWith('protected:')

export async function deliverThreadWakeBatch(tx: Prisma.TransactionClient, input: {
  id: string; workId: string; taskId: string; projectId: string; triggerId: string
  launchRevision: string; prepared: TicketWorkTrigger; seam: TicketWorkSeam
  observed: string[]; pullKey: string; resultKey?: string; fallbackPendingKey?: string
  approvalKeys: ReadonlySet<string>; approvalProtectedKeys: ReadonlySet<string>
  secretProtectedKeys: ReadonlySet<string>
  unresolved: boolean; quiet: boolean; finished?: string; stopWithPending: boolean
  moved: boolean; active: boolean
}) {
  const { id, workId, taskId, projectId, triggerId, launchRevision, prepared, seam, observed, pullKey } = input
  const dedupe = (key: string) => 't3:' + createHash('sha256').update(JSON.stringify([id, key])).digest('hex')
  // Exclude human-question wakes for questions already woken as engineering and later escalated by the coordinator.
  const humanKeys = observed.filter(key => key.startsWith('human-question:'))
  if (humanKeys.length) {
    const priorEngKeys = humanKeys.map(key => dedupe('question:' + key.slice('human-question:'.length)))
    const priorDelivered = new Set((await tx.agentTriggerDelivery.findMany({
      where: { triggerId, dedupeKey: { in: priorEngKeys } }, select: { dedupeKey: true },
    })).map(row => row.dedupeKey))
    for (let i = observed.length - 1; i >= 0; i--) {
      const key = observed[i]!
      if (key.startsWith('human-question:')
        && priorDelivered.has(dedupe('question:' + key.slice('human-question:'.length)))) {
        observed.splice(i, 1)
      }
    }
  }
  if (!observed.length) return
  const uniqueObserved = [...new Set(observed)]
  const payload: TicketTriggerDeliveryPayload = { eventType: 't3_request', devThreadLinkId: id,
    taskId, workId, wakeReason: 't3_request', originKind: 'system', outcome: 'follow' }
  const deliveries = await tx.agentTriggerDelivery.createManyAndReturn({
    data: uniqueObserved.map(requestId => ({ triggerId, source: 'session', payload, status: 'pending' as const,
      dedupeKey: dedupe(requestId), launchRevision })), skipDuplicates: true, select: { id: true, dedupeKey: true },
  })
  const [delivery] = deliveries
  if (!delivery) return
  const deliveredSet = new Set(deliveries.map(d => d.dedupeKey))
  const pull = deliveredSet.has(dedupe(pullKey))
  const child = [...input.approvalKeys].some(key => deliveredSet.has(dedupe(key)))
  const approval = [...input.approvalProtectedKeys].some(key => deliveredSet.has(dedupe(key)))
  const secret = [...input.secretProtectedKeys].some(key => deliveredSet.has(dedupe(key)))
  const humanQuestion = uniqueObserved.some(
    key => key.startsWith('human-question:') && deliveredSet.has(dedupe(key)),
  )
  const pendingQuestion = uniqueObserved.some(
    key => key.startsWith('question-pending:') && deliveredSet.has(dedupe(key)),
  ) || (!!input.fallbackPendingKey && deliveredSet.has(dedupe(input.fallbackPendingKey)) && deliveries.length === 1)
  const onlyPull = pull && deliveries.length === 1
  const advisoryDedupeKeys = new Set(uniqueObserved.filter(key => isAdvisoryWakeKey(key, pullKey)).map(dedupe))
  const preserveObservation = deliveries.every(d => d.dedupeKey != null && advisoryDedupeKeys.has(d.dedupeKey))
  const wakeDeliveryIds = deliveries.map(d => d.id)
  const sent = await dispatchThreadWake(tx, wakeDeliveryIds, preserveObservation, () => seam.wakeTicketWork(tx, {
    trigger: prepared, task: { id: taskId, projectId }, workId, deliveryId: delivery.id,
    reason: 't3_request', machineLess: false, resumes: false, untrusted: false,
    event: { id, kind: 'workflow', eventType: 't3_request', createdAt: new Date(),
      described: describeThreadWake({
        id, unresolved: input.unresolved, child, approval, secret, humanQuestion,
        pendingQuestion, quiet: input.quiet, finished: input.finished, stopWithPending: input.stopWithPending,
        moved: input.moved, active: input.active, pull, onlyPull,
        pendingResult: !!input.resultKey && deliveredSet.has(dedupe(input.resultKey)),
      }) },
  }))
  if (!sent) return
  const deliveredAt = new Date()
  await tx.agentTriggerDelivery.updateMany({ where: { id: { in: wakeDeliveryIds } },
    data: { status: 'delivered', deliveredAt } })
  await tx.agentTrigger.update({ where: { id: triggerId }, data: { lastFiredAt: deliveredAt } })
}
