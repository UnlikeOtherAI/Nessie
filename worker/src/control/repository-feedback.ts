import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { devThreadAdmission, liveDevThreadStates } from '@nessie/executor-manage'
import { createMcpSecretResolver, devT3Connection, DevT3Refusal } from '@nessie/mcp-manage'
import type { RepositoryFeedbackHistory, TicketTriggerDeliveryPayload } from '@nessie/schemas'
import { z } from 'zod'
import { publisher } from '../run/dev-ticket-pull-request.js'
import { settleDevThreadSend } from '../run/dev-thread-send-receipt.js'
import { digest, ticketWorkspaces } from '../run/dev-ticket-workspace.js'
import { feedbackChanges, observationDigest, repositoryFeedbackMessage, retainUnverified } from '../run/repository-feedback-changes.js'
import { readRepositoryFeedback, repositoryFeedbackSnapshot, type RepositoryFeedbackSnapshot } from '../run/repository-feedback-read.js'
import type { WorkerSweepDeps } from '../worker-runtime-types.js'
import { consumeTicketWorkOwner } from './ticket-work-owner.js'
import { createTicketWorkSeam } from './ticket-work.js'
import type { TicketWorkSeam, TicketWorkTrigger } from './ticket-work-seam.js'
import {
  claimRepositoryFeedback, expireRepositoryHints, feedbackSource, lockFeedback, readFeedbackScope,
  sameFeedbackScope, settleRepositoryHints, type FeedbackClaim, type FeedbackScope,
} from './repository-feedback-scope.js'

const uuid = z.string().uuid()
const request = z.object({ key: uuid, historyId: uuid, triggerId: uuid, generation: uuid, launchRevision: z.string(),
  workRevision: z.string(), dispatching: z.boolean().optional(), message: z.string().max(20_000),
  snapshot: repositoryFeedbackSnapshot, deliveredSnapshot: repositoryFeedbackSnapshot })
const stateSchema = z.object({ snapshot: repositoryFeedbackSnapshot.optional(),
  notified: repositoryFeedbackSnapshot.optional(), outbox: request.optional(),
  historyId: uuid.optional(), generation: uuid.optional(), launchRevision: z.string().optional(),
  status: z.enum(['unverified', 'confirmed']).optional(), retry: z.boolean().optional() })
type FeedbackState = z.infer<typeof stateSchema>
const stateOf = (scope: FeedbackScope) => stateSchema.parse(scope.state ?? {})

type Dependencies = Pick<WorkerSweepDeps, 'prisma' | 'encryptionKeyRing' | 'humanAuthorityAdmission' | 'abortSignal'>

export const repositoryFeedbackDependencies = (deps: Dependencies) => ({
  db: deps.prisma, encryption: deps.encryptionKeyRing, routes: ticketWorkspaces,
  resolver: createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing),
  seam: createTicketWorkSeam(deps.prisma, deps.humanAuthorityAdmission),
  host: (route: Parameters<typeof publisher>[0]) => publisher(route, { maxReadBytes: 8 * 1024 * 1024 }),
  connect: devT3Connection, abort: deps.abortSignal,
})
type FeedbackDeps = ReturnType<typeof repositoryFeedbackDependencies>

const save = async (tx: Prisma.TransactionClient, claim: FeedbackClaim, state: FeedbackState) => {
  await tx.devTicketWriter.updateMany({ where: { id: claim.id, feedbackClaim: claim.token },
    data: { feedbackState: state as Prisma.InputJsonObject } })
}

const history = (scope: FeedbackScope, status: RepositoryFeedbackHistory['status'], input?: {
  snapshot: RepositoryFeedbackSnapshot; changed: number; objections: number
}): RepositoryFeedbackHistory => ({ kind: 'repositoryFeedback', status, number: scope.writer.prNumber!,
  ...(input ? { state: input.snapshot.state, changed: input.changed, objections: input.objections } : {}) })

const updateHistory = async (tx: Prisma.TransactionClient, id: string, status: RepositoryFeedbackHistory['status']) => {
  const pending = status === 'waiting'
  await tx.$executeRaw`UPDATE agent_trigger_deliveries SET
    status = ${pending ? 'pending' : status === 'superseded' ? 'skipped' : 'delivered'}::"AgentTriggerDeliveryStatus",
    delivered_at = ${pending ? null : new Date()}, payload = payload || jsonb_build_object('status', ${status}::text)
    WHERE id = ${id}::uuid AND source = ${feedbackSource} AND status = 'pending'`
}

export async function recordFeedbackObservation(deps: FeedbackDeps, claim: FeedbackClaim, scope: FeedbackScope,
  remote: RepositoryFeedbackSnapshot | undefined) {
  return deps.db.$transaction(async tx => {
    await lockFeedback(tx, claim, scope.writer)
    const live = await readFeedbackScope(tx, claim, deps.routes(tx))
    if (!live || !sameFeedbackScope(scope, live)) return
    const state = stateOf(live)
    const sameConnection = state.generation === live.source.generation && state.launchRevision === live.launchRevision
    const addHistory = async (payload: RepositoryFeedbackHistory, pending: boolean) => {
      if (state.historyId && state.historyId !== state.outbox?.historyId) {
        await updateHistory(tx, state.historyId, 'superseded')
      }
      const row = await tx.agentTriggerDelivery.create({ data: { triggerId: claim.repositoryTriggerId,
        launchRevision: live.launchRevision, source: feedbackSource, subjectKey: live.writer.id, payload,
        status: pending ? 'pending' : 'delivered', ...(pending ? {} : { deliveredAt: new Date() }) }, select: { id: true } })
      state.historyId = row.id
      await tx.taskEvent.create({ data: { taskId: live.writer.taskId,
        eventType: payload.status === 'unverified' ? 'repository_feedback_unverified' : 'repository_feedback',
        payload: { origin: { kind: 'system' }, ...payload, triggerId: claim.repositoryTriggerId } } })
    }
    state.generation = live.source.generation
    state.launchRevision = live.launchRevision
    if (!remote) {
      if (state.status !== 'unverified' || !sameConnection) {
        await addHistory(history(live, 'unverified'), false)
        await tx.agentTicketWork.update({ where: { id: live.writer.workId }, data: { lastChecks: Prisma.DbNull } })
      }
      state.status = 'unverified'
      state.retry = true
      await save(tx, claim, state)
      return
    }
    const snapshot = retainUnverified(remote, state.snapshot)
    const previous = state.snapshot
    const changes = feedbackChanges(snapshot, state.notified, live.writer.prHead, claim.createdAt)
    const deliveredSnapshot = retainUnverified(remote, state.notified)
    // Establish a quiet baseline for healthy new work. A later status transition
    // is still actionable even when the baseline never needed a T3 turn.
    if (changes.count === 0 && !state.outbox) state.notified = deliveredSnapshot
    const changed = !previous || observationDigest(previous) !== observationDigest(snapshot)
    if (changed || !sameConnection || state.status !== 'confirmed') {
      await addHistory(history(live, snapshot.incomplete.length ? 'partial' : changes.count ? 'waiting' : 'observed',
        { snapshot, changed: changes.count, objections: changes.objections.length }), changes.count > 0)
    }
    if (changed || state.status !== 'confirmed') {
      const verified = Object.values(remote.checks)
      const counts = {
        passed: verified.filter(check => check.state === 'passed').length,
        failed: verified.filter(check => check.state === 'failed').length,
        pending: verified.filter(check => check.state === 'pending' || check.state === 'unknown').length,
      }
      const incompleteCI = snapshot.incomplete.some(lane => ['actions', 'statuses', 'checks'].includes(lane))
      await tx.agentTicketWork.update({ where: { id: live.writer.workId }, data: {
        lastPrState: snapshot.state.toUpperCase(), prSeenAt: new Date(),
        lastChecks: incompleteCI && !counts.failed ? Prisma.DbNull : counts,
      } })
    }
    state.status = 'confirmed'
    state.snapshot = snapshot
    state.retry = !!state.outbox || changes.count > 0
      || snapshot.incomplete.some(lane => lane !== 'queue' || live.source.provider === 'github')
    await save(tx, claim, state)
    await settleRepositoryHints(tx, claim, live, snapshot.head, snapshot.incomplete.length > 0)
    return { live, state, changes, deliveredSnapshot }
  })
}

async function admitFeedbackMachine(tx: Prisma.TransactionClient, deps: FeedbackDeps, scope: FeedbackScope) {
  const { writer, link } = scope
  // Keep the existing environment/machine admission order used by an explicit T3 send.
  await tx.$queryRaw`SELECT id FROM dev_environments WHERE id = ${link.environmentId}::uuid FOR UPDATE`
  const env = await tx.devEnvironment.findFirst({ where: { id: link.environmentId,
    organizationId: writer.organizationId, teamId: writer.teamId, instanceId: writer.intent.instanceId } })
  return !!env && !await devThreadAdmission(tx, deps.encryption, env, writer.taskId, null, {
    id: writer.id, active: liveDevThreadStates.some(value => value === link.state),
  })
}

async function armFeedbackRequest(deps: FeedbackDeps, claim: FeedbackClaim, scope: FeedbackScope, historyId: string,
  snapshot: RepositoryFeedbackSnapshot, deliveredSnapshot: RepositoryFeedbackSnapshot, message: string,
  prepared: Awaited<ReturnType<NonNullable<TicketWorkSeam['prepare']>>>) {
  const { writer } = scope
  const key = randomUUID()
  message += `\nNessie delivery reference ${key}.`
  const outbox = { key, historyId, triggerId: claim.repositoryTriggerId, generation: scope.source.generation,
    launchRevision: scope.launchRevision, workRevision: scope.workRevision, snapshot, deliveredSnapshot, message }
  return deps.db.$transaction(async tx => {
    if (!await admitFeedbackMachine(tx, deps, scope)) return
    await lockFeedback(tx, claim, writer)
    const live = await readFeedbackScope(tx, claim, deps.routes(tx))
    if (!live || live.parked || live.writer.pendingTurn || !sameFeedbackScope(scope, live)) return
    const state = stateOf(live)
    const delivery = await tx.agentTriggerDelivery.findFirst({ where: { id: historyId, source: feedbackSource,
      triggerId: claim.repositoryTriggerId, status: 'pending' }, select: { id: true } })
    if (!delivery || state.historyId !== historyId || state.outbox || state.status !== 'confirmed' || !state.snapshot
      || observationDigest(state.snapshot) !== observationDigest(snapshot)) return
    // The repository delivery records the host observation. The work trigger
    // owns the wake receipt and all authority for the queued ticket turn.
    const payload: TicketTriggerDeliveryPayload = { eventType: 'repository_feedback', devThreadLinkId: writer.id,
      taskId: writer.taskId, workId: writer.workId, originKind: 'system', wakeReason: 'repository_feedback',
      outcome: 'follow', untrusted: true }
    const wake = await tx.agentTriggerDelivery.create({ data: { triggerId: claim.workTriggerId,
      launchRevision: live.workRevision, source: feedbackSource, payload, dedupeKey: `feedback-wake:${historyId}`,
      status: 'pending' }, select: { id: true } })
    const outcome = await deps.seam.wakeTicketWork(tx, {
      trigger: prepared, deliveryId: wake.id,
      workId: writer.workId, task: { id: writer.taskId, projectId: writer.projectId },
      reason: 'repository_feedback', untrusted: true, machineLess: false, resumes: false,
      event: { id: historyId, eventType: 'repository_feedback', kind: 'workflow', createdAt: new Date(), described: {
        summary: 'Pull request feedback for the original T3 writer',
        text: 'Nessie confirmed changes on this ticket’s pull request and queued a notice for its original T3 writer. '
          + 'The repository trigger has the delivery record. This wake supplies no approval or new work authority.',
      } },
    })
    if (outcome.outcome === 'refused') throw new Error('Ticket feedback wake no longer applies')
    await tx.agentTriggerDelivery.update({ where: { id: wake.id }, data: { status: 'delivered', deliveredAt: new Date() } })
    await tx.devTicketWriter.update({ where: { id: writer.id }, data: { pendingTurn: outbox.key,
      pendingDigest: digest({ sessionId: writer.id, requestKey: outbox.key, message }) } })
    await save(tx, claim, { ...state, retry: true, outbox })
    return outbox
  })
}

export async function reconcileRepositoryFeedback(deps: FeedbackDeps, claim: FeedbackClaim) {
  const scope = await readFeedbackScope(deps.db, claim, deps.routes(deps.db))
  if (!scope || deps.abort.aborted) return
  const remote = await deps.host(scope.route).then(host => readRepositoryFeedback(scope.writer, host))
    .catch(() => undefined)
  const observation = await recordFeedbackObservation(deps, claim, scope, remote)
  if (!observation || !remote || observation.live.parked || deps.abort.aborted) return
  const { state, live, changes, deliveredSnapshot } = observation
  if (!state.outbox && (!state.historyId || !changes.count || live.writer.pendingTurn)) return
  const { writer, link } = live
  const prepared: TicketWorkTrigger = await deps.seam.prepare?.({ trigger: live.workTrigger, workId: writer.workId })
    ?? live.workTrigger
  if (prepared.ownerPreparationError) throw prepared.ownerPreparationError
  const connection = await deps.connect(deps.db, deps.resolver, writer.organizationId,
    writer.intent.instanceId, claim.workTriggerId)
  if (connection.credentialDigest !== link.credentialDigest) return
  const { client } = connection
  const page = await client.read(link.threadId!, { limit: state.outbox ? 100 : 1 }, 10)
  const thread = page.thread
  if (thread.threadId !== writer.sessionId || thread.projectId !== writer.intent.t3ProjectId
    || !thread.worktreePath || thread.worktreePath !== writer.worktree || thread.branch !== writer.branch
    || thread.providerInstanceId !== writer.intent.provider || thread.model !== writer.intent.choice.model
    || thread.runtimeMode !== 'approval-required') return
  const prior = state.outbox
  const priorItem = prior?.dispatching ? page.items.find(item =>
    item.type === 'user_message' && item.messageId && item.runId
    && item.text === prior.message && item.sourceThreadId === link.threadId && item.visibility === 'local') : undefined
  const priorRun = priorItem && page.recentRuns?.find(run => run.runId === priorItem.runId)
  const known = priorItem?.messageId && priorRun ? { threadId: link.threadId!, runId: priorRun.runId,
    messageId: priorItem.messageId, status: priorRun.status, delivery: 'queued' as const } : undefined
  if (!known && (thread.archived || thread.settled || thread.readOnly || thread.snoozed || thread.pendingRequestCount
    || ['interrupted', 'failed', 'cancelled', 'rolled_back'].includes(thread.status))) return
  // An uncertain response can already have started the exact persisted turn.
  // Reinvoke only its existing idempotency key. A fresh notice never queues
  // behind a busy thread or steers a turn we did not launch.
  if (!state.outbox && (thread.activeRunId || thread.latestRunId !== writer.lastRunId
    || ['preparing', 'queued', 'starting', 'running', 'waiting', 'interrupted', 'failed', 'cancelled', 'rolled_back']
      .includes(thread.status))) return
  const pending = state.outbox ?? await armFeedbackRequest(deps, claim, live, state.historyId!, state.snapshot!,
    deliveredSnapshot, repositoryFeedbackMessage(writer, state.snapshot!, changes), prepared)
  if (!pending || deps.abort.aborted) return
  const sendDigest = digest({ sessionId: writer.id, requestKey: pending.key, message: pending.message })
  const effect = known || await deps.db.$transaction(async tx => {
    if (!await admitFeedbackMachine(tx, deps, live)) return false
    await lockFeedback(tx, claim, writer)
    const fresh = await readFeedbackScope(tx, claim, deps.routes(tx))
    if (!fresh || fresh.parked || !sameFeedbackScope(live, fresh)
      || fresh.writer.pendingTurn !== pending.key) return false
    const current = stateOf(fresh)
    if (current.outbox?.key !== pending.key || !current.snapshot) return false
    const stillCurrent = pending.triggerId === claim.repositoryTriggerId
      && pending.generation === fresh.source.generation
      && pending.launchRevision === fresh.launchRevision && pending.workRevision === fresh.workRevision
      && observationDigest(pending.snapshot) === observationDigest(current.snapshot)
    if (!stillCurrent) {
      if (!current.outbox.dispatching) {
        await tx.devTicketWriter.updateMany({ where: { id: writer.id, pendingTurn: pending.key },
          data: { pendingTurn: null, pendingDigest: null } })
        await updateHistory(tx, pending.historyId, 'superseded')
        delete current.outbox
        await save(tx, claim, current)
      }
      return false
    }
    await consumeTicketWorkOwner(tx, prepared, writer.projectId, writer.workId)
    current.outbox.dispatching = true
    await save(tx, claim, current)
    return true
  })
  if (!effect) return
  const requestId = writer.id + '/' + pending.key
  const sent = known ?? await client.send(link.threadId!, pending.message, requestId, 'queue').catch(error => {
    if (error instanceof DevT3Refusal) return null
    throw error
  })
  await deps.db.$transaction(async tx => {
    await lockFeedback(tx, claim, writer)
    if (sent) await settleDevThreadSend(tx, { writerId: writer.id, requestKey: pending.key, digest: sendDigest, sent })
    const row = await tx.devTicketWriter.findUnique({ where: { id: writer.id }, select: { feedbackState: true } })
    const current = stateSchema.parse(row?.feedbackState ?? {})
    if (current.outbox?.key !== pending.key) return
    if (!sent) current.outbox.dispatching = false
    else {
      await updateHistory(tx, pending.historyId, 'sent')
      await tx.taskEvent.create({ data: { taskId: writer.taskId, eventType: 'repository_feedback_sent',
        payload: { origin: { kind: 'system' }, ...history(live, 'sent'), triggerId: pending.triggerId } } })
      await tx.agentTrigger.updateMany({ where: { id: pending.triggerId, launchRevision: pending.launchRevision },
        data: { lastFiredAt: new Date() } })
      current.notified = pending.deliveredSnapshot
      delete current.outbox
    }
    // A newer observation made while the result was uncertain still has its own turn due.
    current.retry = true
    await tx.devTicketWriter.update({ where: { id: writer.id },
      data: { feedbackState: current as Prisma.InputJsonObject } })
  })
}

export async function sweepRepositoryFeedback(deps: FeedbackDeps, now = new Date()) {
  if (deps.abort.aborted) return
  await expireRepositoryHints(deps.db, now)
  const claims = await claimRepositoryFeedback(deps.db, now)
  await Promise.all(claims.map(async claim => {
    try { await reconcileRepositoryFeedback(deps, claim) }
    catch { console.warn('[worker.repository-feedback] unable to reconcile', { writerId: claim.id }) }
  }))
}
