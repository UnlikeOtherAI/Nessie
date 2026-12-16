import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { devThreadAdmission, liveDevThreadStates } from '@nessie/executor-manage'
import { createMcpSecretResolver, devT3Connection, DevT3Refusal, type DevT3Client } from '@nessie/mcp-manage'
import type { RepositoryFeedbackHistory, TicketTriggerDeliveryPayload } from '@nessie/schemas'
import { z } from 'zod'
import { publisher } from '../run/dev-ticket-pull-request.js'
import { HumanAuthorityDeferredError } from '../run/human-authority.js'
import { currentWorkspace, readWriter, WriterWithdrawn, type TicketWriter } from '../run/dev-ticket-writer.js'
import { settleDevThreadSend, type DevThreadSendReceipt } from '../run/dev-thread-send-receipt.js'
import { digest, ticketWorkspaces, type TicketWorkspace } from '../run/dev-ticket-workspace.js'
import { feedbackChanges, observationDigest, repositoryFeedbackMessage, retainUnverified,
  writerPullRequestUrl } from '../run/repository-feedback-changes.js'
import { readRepositoryFeedback, repositoryFeedbackSnapshot, type RepositoryFeedbackSnapshot } from '../run/repository-feedback-read.js'
import type { WorkerSweepDeps } from '../worker-runtime-types.js'
import { consumeTicketWorkOwner } from './ticket-work-owner.js'
import { TriggerLaunchOriginError } from './trigger-origin.js'
import { createTicketWorkSeam } from './ticket-work.js'
import type { TicketWorkSeam, TicketWorkTrigger } from './ticket-work-seam.js'
import {
  claimRepositoryFeedback, expireRepositoryHints, feedbackSource, lockFeedback, lockFeedbackTriggers, lockFeedbackWork,
  readFeedbackRepository, readFeedbackScope, scopedLink, sameFeedbackScope, settleRepositoryHints,
  type FeedbackClaim, type FeedbackScope,
} from './repository-feedback-scope.js'

const uuid = z.string().uuid()
const request = z.object({ key: uuid, historyId: uuid, triggerId: uuid, generation: uuid, launchRevision: z.string(),
  workRevision: z.string(), dispatching: z.boolean().optional(), lookupAfter: z.number().int().optional(),
  message: z.string().max(20_000),
  snapshot: repositoryFeedbackSnapshot, deliveredSnapshot: repositoryFeedbackSnapshot })
const stateSchema = z.object({ snapshot: repositoryFeedbackSnapshot.optional(),
  notified: repositoryFeedbackSnapshot.optional(), outbox: request.optional(),
  historyId: uuid.optional(), generation: uuid.optional(), launchRevision: z.string().optional(),
  status: z.enum(['unverified', 'confirmed']).optional(), readAfter: z.string().datetime().optional() })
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

const history = (scope: Pick<FeedbackScope, 'writer'>, status: RepositoryFeedbackHistory['status'], input?: {
  snapshot: RepositoryFeedbackSnapshot; changed: number; objections: number
}): RepositoryFeedbackHistory => ({ kind: 'repositoryFeedback', status, number: scope.writer.prNumber!,
  ...(input ? { state: input.snapshot.state, changed: input.changed, objections: input.objections } : {}) })

const recordFeedbackEvent = (tx: Prisma.TransactionClient, writer: TicketWriter, triggerId: string,
  payload: RepositoryFeedbackHistory) => tx.taskEvent.create({ data: { taskId: writer.taskId,
  eventType: payload.status === 'unverified' ? 'repository_feedback_unverified'
    : payload.status === 'sent' ? 'repository_feedback_sent' : 'repository_feedback',
  payload: { origin: { kind: 'system' }, ...payload, triggerId, teamId: writer.teamId, projectId: writer.projectId },
} })

const updateHistory = async (tx: Prisma.TransactionClient, id: string, status: RepositoryFeedbackHistory['status']) => {
  const pending = status === 'waiting'
  await tx.$executeRaw`UPDATE agent_trigger_deliveries SET
    status = ${pending ? 'pending' : status === 'superseded' ? 'skipped' : 'delivered'}::"AgentTriggerDeliveryStatus",
    delivered_at = ${pending ? null : new Date()}, payload = payload || jsonb_build_object('status', ${status}::text)
    WHERE id = ${id}::uuid AND source = ${feedbackSource} AND status = 'pending'`
}

export async function recordFeedbackObservation(deps: FeedbackDeps, claim: FeedbackClaim, scope: FeedbackScope,
  remote: RepositoryFeedbackSnapshot | undefined, readAfter?: string) {
  return deps.db.$transaction(async tx => {
    await lockFeedback(tx, claim, scope.writer)
    const live = await readFeedbackScope(tx, claim, deps.routes(tx))
    if (!live || !sameFeedbackScope(scope, live)) return
    const state = stateOf(live)
    state.readAfter = readAfter
    const sameConnection = state.generation === live.source.generation && state.launchRevision === live.launchRevision
    const addHistory = async (payload: RepositoryFeedbackHistory, pending: boolean) => {
      if (state.historyId && state.historyId !== state.outbox?.historyId) {
        await updateHistory(tx, state.historyId, 'superseded')
      }
      const row = await tx.agentTriggerDelivery.create({ data: { triggerId: claim.repositoryTriggerId,
        launchRevision: live.launchRevision, source: feedbackSource, subjectKey: live.writer.id, payload,
        status: pending ? 'pending' : 'delivered', ...(pending ? {} : { deliveredAt: new Date() }) }, select: { id: true } })
      state.historyId = row.id
      await recordFeedbackEvent(tx, live.writer, claim.repositoryTriggerId, payload)
    }
    state.generation = live.source.generation
    state.launchRevision = live.launchRevision
    if (!remote) {
      if (state.status !== 'unverified' || !sameConnection) {
        await addHistory(history(live, 'unverified'), false)
        await tx.agentTicketWork.update({ where: { id: live.writer.workId }, data: { lastChecks: Prisma.DbNull } })
      }
      state.status = 'unverified'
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
    await save(tx, claim, state)
    await settleRepositoryHints(tx, claim, live, snapshot.head, snapshot.incomplete.length > 0)
    return { live, state, changes, deliveredSnapshot }
  })
}

export async function lockFeedbackAdmission(tx: Prisma.TransactionClient, claim: FeedbackClaim, scope: FeedbackScope) {
  await lockFeedbackTriggers(tx, claim)
  await tx.$queryRaw`SELECT id FROM dev_environments WHERE id = ${scope.link.environmentId}::uuid FOR UPDATE`
  await lockFeedbackWork(tx, claim, scope.writer)
}

async function admitFeedbackMachine(tx: Prisma.TransactionClient, deps: FeedbackDeps, scope: FeedbackScope) {
  const { writer, link } = scope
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
    await lockFeedbackAdmission(tx, claim, scope)
    if (!await admitFeedbackMachine(tx, deps, scope)) return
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
    const wake = await tx.agentTriggerDelivery.create({ data: { triggerId: live.workTrigger.id,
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
    await save(tx, claim, { ...state, outbox })
    return outbox
  })
}

const sameRequestAuthority = (request: NonNullable<FeedbackState['outbox']>, claim: FeedbackClaim, scope: FeedbackScope) =>
  request.triggerId === claim.repositoryTriggerId && request.generation === scope.source.generation
    && request.launchRevision === scope.launchRevision && request.workRevision === scope.workRevision

const scopeUnconfirmed = (error: unknown) => error instanceof WriterWithdrawn
  || error instanceof TriggerLaunchOriginError || error instanceof HumanAuthorityDeferredError

type ReceiptLookup = { kind: 'accepted'; receipt: DevThreadSendReceipt }
  | { kind: 'absent' } | { kind: 'unconfirmed'; afterPosition?: number }

/** A rotated trigger can reconcile an already accepted turn without replaying it.
 * Use the existing activity cursor and compare complete, local messages only. */
async function readFeedbackReceipt(client: DevT3Client, scope: Pick<FeedbackScope, 'writer' | 'link'>,
  pending: NonNullable<FeedbackState['outbox']>): Promise<ReceiptLookup> {
  const threadId = scope.link.threadId!
  let afterPosition = pending.lookupAfter
  for (let index = 0; index < 12; index++) {
    const page = await client.read(threadId, { limit: 100, afterPosition }, pending.message.length + 1)
    if (page.thread.projectId !== scope.writer.intent.t3ProjectId) return { kind: 'unconfirmed' }
    const item = page.items.find(item => item.type === 'user_message' && !item.textTruncated
      && item.text === pending.message && item.runId && item.messageId)
    const run = item && page.recentRuns?.find(run => run.runId === item.runId)
    if (item?.messageId && item.runId) return { kind: 'accepted', receipt: {
      threadId, runId: item.runId, messageId: item.messageId, status: run?.status ?? 'queued', delivery: 'queued',
    } }
    if (!page.hasMore) return { kind: 'absent' }
    if (page.nextPosition === null || page.nextPosition <= (afterPosition ?? -1)) break
    afterPosition = page.nextPosition
  }
  return { kind: 'unconfirmed', afterPosition }
}

async function clearFeedbackRequest(tx: Prisma.TransactionClient, claim: FeedbackClaim,
  scope: Pick<FeedbackScope, 'writer'>, state: FeedbackState) {
  const pending = state.outbox!
  await tx.devTicketWriter.updateMany({ where: { id: scope.writer.id, pendingTurn: pending.key },
    data: { pendingTurn: null, pendingDigest: null } })
  await updateHistory(tx, pending.historyId, 'superseded')
  delete state.outbox
  await save(tx, claim, state)
}

async function deliverFeedbackRequest(deps: FeedbackDeps, claim: FeedbackClaim, live: FeedbackScope,
  pending: NonNullable<FeedbackState['outbox']>, client: DevT3Client, prepared: TicketWorkTrigger, idle: boolean) {
  const { writer, link } = live
  const effect = await deps.db.$transaction(async tx => {
    await lockFeedbackAdmission(tx, claim, live)
    const fresh = await readFeedbackScope(tx, claim, deps.routes(tx))
    if (!fresh || fresh.parked || !sameFeedbackScope(live, fresh)
      || fresh.writer.pendingTurn !== pending.key || !await admitFeedbackMachine(tx, deps, fresh)) return 'wait'
    const current = stateOf(fresh)
    if (current.outbox?.key !== pending.key) return 'wait'
    const canReplay = sameRequestAuthority(pending, claim, fresh)
    const latest = current.snapshot && observationDigest(pending.snapshot) === observationDigest(current.snapshot)
    if (!canReplay || !current.outbox.dispatching && !latest) {
      if (current.outbox.dispatching) return 'lookup'
      await clearFeedbackRequest(tx, claim, fresh, current)
      return 'wait'
    }
    if (!idle) return current.outbox.dispatching ? 'lookup' : 'wait'
    await consumeTicketWorkOwner(tx, prepared, writer.projectId, writer.workId)
    current.outbox.dispatching = true
    await save(tx, claim, current)
    return 'send'
  })
  if (effect === 'wait') return

  const requestId = writer.id + '/' + pending.key
  const result: ReceiptLookup = effect === 'lookup' ? await readFeedbackReceipt(client, live, pending)
    : await client.send(link.threadId!, pending.message, requestId, 'queue').then(
      receipt => ({ kind: 'accepted', receipt } as const), error => {
        if (error instanceof DevT3Refusal) return { kind: 'absent' } as const
        throw error
      })
  const postGrant = result.kind === 'accepted'
    ? await deps.seam.prepare?.({ trigger: live.workTrigger, workId: writer.workId }) ?? prepared : prepared
  const revoke = await deps.db.$transaction(async tx => {
    await lockFeedbackAdmission(tx, claim, live)
    const row = await tx.devTicketWriter.findUnique({ where: { id: writer.id }, select: { feedbackState: true } })
    const current = stateSchema.parse(row?.feedbackState ?? {})
    if (current.outbox?.key !== pending.key) return false
    if (result.kind === 'unconfirmed') {
      current.outbox.lookupAfter = result.afterPosition
      await save(tx, claim, current)
      return false
    }
    if (result.kind === 'absent') {
      await clearFeedbackRequest(tx, claim, live, current)
      return false
    }
    // Determine authority before advancing lastRunId. A rotated repository may
    // acknowledge a previously accepted turn without admitting a replay.
    let authorized: boolean
    try {
      const fresh = await readFeedbackScope(tx, claim, deps.routes(tx))
      authorized = !!fresh && !fresh.parked && sameFeedbackScope(live, fresh)
        && await admitFeedbackMachine(tx, deps, fresh)
      if (authorized) await consumeTicketWorkOwner(tx, postGrant, writer.projectId, writer.workId)
    } catch (error) {
      if (!scopeUnconfirmed(error)) throw error
      authorized = false
    }
    const sendDigest = digest({ sessionId: writer.id, requestKey: pending.key, message: pending.message })
    await settleDevThreadSend(tx, { writerId: writer.id, requestKey: pending.key, digest: sendDigest,
      sent: result.receipt, allowReleasedReceipt: !authorized })
    if (!authorized) {
      await tx.devTicketWriter.updateMany({ where: { id: writer.id, releasedAt: null, withdrawnAt: null },
        data: { withdrawnAt: new Date(), checkedAt: null } })
      await updateHistory(tx, pending.historyId, 'superseded')
    } else {
      await updateHistory(tx, pending.historyId, 'sent')
      await recordFeedbackEvent(tx, writer, pending.triggerId, history(live, 'sent'))
      await tx.agentTrigger.updateMany({ where: { id: pending.triggerId, launchRevision: pending.launchRevision },
        data: { lastFiredAt: new Date() } })
      current.notified = pending.deliveredSnapshot
    }
    delete current.outbox
    await tx.devTicketWriter.update({ where: { id: writer.id },
      data: { feedbackState: current as Prisma.InputJsonObject } })
    return !authorized
  })
  if (revoke && result.kind === 'accepted') {
    await client.interrupt(link.threadId!, requestId + '/withdrawn/' + result.receipt.runId)
  }
}

async function loadFeedback(deps: FeedbackDeps, claim: FeedbackClaim, writer: TicketWriter,
  route: TicketWorkspace, stateOnly = false) {
  let readAfter = 0
  const remote = await deps.host(route).then(host => readRepositoryFeedback(writer, host, { stateOnly,
    onRateLimit: until => { readAfter = Math.max(readAfter, until.getTime()) },
  })).catch(() => undefined)
  if (!remote) readAfter = Math.max(readAfter, claim.checkedAt.getTime() + 10 * 60_000)
  return { remote, readAfter: readAfter ? new Date(readAfter).toISOString() : undefined }
}

async function reconcileRetiredFeedback(deps: FeedbackDeps, claim: FeedbackClaim, writer: TicketWriter) {
  const repository = await readFeedbackRepository(deps.db, claim, writer)
  if (!repository) return
  const route = (await deps.routes(deps.db)(writer)).find(candidate => {
    const repo = candidate.repository
    return candidate.teamId === writer.teamId && candidate.projectId === writer.projectId
      && candidate.organizationId === writer.organizationId && repo.provider === writer.intent.repository.provider
      && repo.host === repository.source.host && repo.repositoryId === repository.source.repositoryId
      && repo.repository.toLowerCase() === repository.source.repository.toLowerCase()
      && repo.base === repository.source.base && repo.publisher === writer.intent.repository.publisher
  })
  if (!route) return
  const { remote, readAfter } = await loadFeedback(deps, claim, writer, route, true)
  await deps.db.$transaction(async tx => {
    await lockFeedback(tx, claim, writer)
    const row = await tx.devTicketWriter.findFirst({ where: { id: writer.id, feedbackClaim: claim.token,
      prNumber: writer.prNumber, OR: [{ withdrawnAt: { not: null } }, { releasedAt: { not: null } }] },
      select: { feedbackState: true } })
    const fresh = await readFeedbackRepository(tx, claim, writer)
    if (!row || fresh?.launchRevision !== repository.launchRevision
      || fresh?.source.generation !== repository.source.generation) return
    const state = stateSchema.parse(row.feedbackState ?? {})
    state.readAfter = readAfter
    if (remote && state.snapshot?.state !== remote.state) {
      const payload = history({ writer }, 'observed', { snapshot: remote, changed: 1, objections: 0 })
      await tx.agentTriggerDelivery.create({ data: { triggerId: claim.repositoryTriggerId,
        launchRevision: fresh.launchRevision, source: feedbackSource, subjectKey: writer.id, payload,
        status: 'delivered', deliveredAt: new Date() } })
      await recordFeedbackEvent(tx, writer, claim.repositoryTriggerId, payload)
      await tx.agentTicketWork.updateMany({ where: { id: writer.workId, projectId: writer.projectId,
        pullRequestUrl: writerPullRequestUrl(writer) }, data: { lastPrState: remote.state.toUpperCase(),
        prSeenAt: new Date() } })
      state.snapshot = remote
    }
    await save(tx, claim, state)
    if (remote) await settleRepositoryHints(tx, claim, { ...fresh, writer }, remote.head, false)
  })
}

async function reconcileUnboundFeedback(deps: FeedbackDeps, claim: FeedbackClaim, writer: TicketWriter) {
  const row = await deps.db.devTicketWriter.findFirst({ where: { id: writer.id, feedbackClaim: claim.token },
    select: { feedbackState: true } })
  const pending = stateSchema.parse(row?.feedbackState ?? {}).outbox
  if (!pending || writer.pendingTurn !== pending.key) return
  const link = await deps.db.devThreadLink.findUnique({ where: { id: writer.id } })
  if (!link?.threadId || !scopedLink(writer, link)) return
  // This is receipt recovery for a previously admitted effect. It uses the
  // immutable connection and never re-sends from a disabled repository.
  const result: ReceiptLookup = pending.dispatching ? await (async () => {
    await currentWorkspace(deps.db, writer, link, deps.routes(deps.db))
    const connection = await deps.connect(deps.db, deps.resolver, writer.organizationId,
      writer.intent.instanceId, claim.workTriggerId)
    if (connection.credentialDigest !== link.credentialDigest) return { kind: 'unconfirmed' } as const
    return readFeedbackReceipt(connection.client, { writer, link }, pending).catch(error => {
      if (error instanceof DevT3Refusal && error.code === 'thread_not_found') return { kind: 'absent' } as const
      throw error
    })
  })() : { kind: 'absent' }
  await deps.db.$transaction(async tx => {
    await lockFeedback(tx, claim, writer)
    const locked = await tx.devTicketWriter.findFirst({ where: { id: writer.id, feedbackClaim: claim.token,
      pendingTurn: pending.key }, select: { feedbackState: true } })
    const current = stateSchema.parse(locked?.feedbackState ?? {})
    if (current.outbox?.key !== pending.key) return
    if (result.kind === 'unconfirmed') {
      current.outbox.lookupAfter = result.afterPosition
      await save(tx, claim, current)
      return
    }
    if (result.kind === 'accepted') {
      await settleDevThreadSend(tx, { writerId: writer.id, requestKey: pending.key,
        digest: digest({ sessionId: writer.id, requestKey: pending.key, message: pending.message }),
        sent: result.receipt })
      current.notified = pending.deliveredSnapshot
    }
    await clearFeedbackRequest(tx, claim, { writer }, current)
  })
}

export async function reconcileRepositoryFeedback(deps: FeedbackDeps, claim: FeedbackClaim) {
  if (deps.abort.aborted) return
  const initial = await readWriter(deps.db, claim.id)
  if (!initial) return
  if (initial.releasedAt || initial.withdrawnAt) return reconcileRetiredFeedback(deps, claim, initial)
  const scope = await readFeedbackScope(deps.db, claim, deps.routes(deps.db))
  if (!scope) return reconcileUnboundFeedback(deps, claim, initial)
  const { remote, readAfter } = await loadFeedback(deps, claim, scope.writer, scope.route)
  const observation = await recordFeedbackObservation(deps, claim, scope, remote, readAfter)
  if (deps.abort.aborted) return
  if (!remote) return reconcileUnboundFeedback(deps, claim, initial)
  if (!observation || observation.live.parked) return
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
  const { thread } = await client.read(link.threadId!, { limit: 1 }, 10)
  if (thread.threadId !== writer.sessionId || thread.projectId !== writer.intent.t3ProjectId
    || !thread.worktreePath || thread.worktreePath !== writer.worktree || thread.branch !== writer.branch
    || thread.providerInstanceId !== writer.intent.provider || thread.model !== writer.intent.choice.model
    || thread.runtimeMode !== 'approval-required' || thread.archived || thread.settled || thread.readOnly || thread.snoozed
    || ['interrupted', 'failed', 'cancelled', 'rolled_back'].includes(thread.status)) return
  const idle = !thread.pendingRequestCount && !thread.activeRunId && thread.latestRunId === writer.lastRunId
    && !['preparing', 'queued', 'starting', 'running', 'waiting'].includes(thread.status)
  if (!state.outbox && !idle) return
  const pending = state.outbox ?? await armFeedbackRequest(deps, claim, live, state.historyId!, state.snapshot!,
    deliveredSnapshot, repositoryFeedbackMessage(writer, state.snapshot!, changes), prepared)
  if (pending && !deps.abort.aborted) await deliverFeedbackRequest(deps, claim, live, pending, client, prepared, idle)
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
