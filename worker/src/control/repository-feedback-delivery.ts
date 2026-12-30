import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { devThreadAdmission, liveDevThreadStates } from '@nessie/executor-manage'
import { DevT3Error, DevT3Refusal, type DevT3Client } from '@nessie/mcp-manage'
import type { TicketTriggerDeliveryPayload } from '@nessie/schemas'
import { settleDevThreadSend, type DevThreadSendReceipt } from '../run/dev-thread-send-receipt.js'
import { coordinationSession } from '../run/dev-ticket-coordination.js'
import { clearProvenStalePendingPage } from '../run/dev-ticket-stale-pending.js'
import { followThreadConfig } from '../run/dev-ticket-config.js'
import { projectTurn } from '../run/dev-ticket-follow.js'
import { followHandedOffSession } from '../run/dev-ticket-handoff.js'
import { pendingRun } from '../run/dev-ticket-import-proof.js'
import { idleBehindCancelledQueue, WriterWithdrawn, type TicketWriter } from '../run/dev-ticket-writer.js'
import { digest } from '../run/dev-ticket-workspace.js'
import { HumanAuthorityDeferredError } from '../run/human-authority.js'
import { feedbackChanges, observationDigest, repositoryFeedbackMessage,
  writerPullRequestUrl } from '../run/repository-feedback-changes.js'
import type { RepositoryFeedbackSnapshot } from '../run/repository-feedback-read.js'
import { feedbackTransition, type FeedbackCandidate, type FeedbackThread } from './repository-feedback-outbox.js'
import {
  history, recordFeedbackEvent, save, stateOf, stateSchema, updateHistory,
  type FeedbackDeps, type FeedbackRequest, type FeedbackState,
} from './repository-feedback-records.js'
import {
  feedbackSource, lockFeedback, lockFeedbackTriggers, lockFeedbackWork, readFeedbackScope, scopedLink,
  sameFeedbackScope, type FeedbackClaim, type FeedbackScope,
} from './repository-feedback-scope.js'
import { consumeTicketWorkOwner } from './ticket-work-owner.js'
import type { TicketWorkTrigger } from './ticket-work-seam.js'
import { TriggerLaunchOriginError } from './trigger-origin.js'

type DeliverySubject = Pick<FeedbackScope, 'writer' | 'link'>
export type FeedbackObservation = {
  live: FeedbackScope
  changes: ReturnType<typeof feedbackChanges>
  deliveredSnapshot: RepositoryFeedbackSnapshot
}
type Receipt = { kind: 'accepted'; value: DevThreadSendReceipt; direct?: true } | { kind: 'absent'; terminal: boolean }
  | { kind: 'refused' }
  | { kind: 'unconfirmed'; afterPosition?: number }

const scopeUnconfirmed = (error: unknown) => error instanceof WriterWithdrawn
  || error instanceof TriggerLaunchOriginError || error instanceof HumanAuthorityDeferredError

export async function readDeliveryScope(db: Prisma.TransactionClient, deps: FeedbackDeps, claim: FeedbackClaim) {
  try { return await readFeedbackScope(db, claim, deps.routes(db)) }
  catch (error) { if (!scopeUnconfirmed(error)) throw error }
}

export async function lockFeedbackAdmission(tx: Prisma.TransactionClient, claim: FeedbackClaim,
  { link, writer }: DeliverySubject, requestTriggerId?: string) {
  await lockFeedbackTriggers(tx, claim, requestTriggerId)
  const [env] = await tx.$queryRaw<{ machine_id: string | null }[]>`SELECT machine_id FROM dev_environments
    WHERE id = ${link.environmentId}::uuid FOR UPDATE`
  // Match native and T3 start admission across environments on the same Computer.
  if (env?.machine_id) await tx.$queryRaw`SELECT id FROM executors WHERE id = ${env.machine_id}::uuid FOR NO KEY UPDATE`
  await lockFeedbackWork(tx, claim, writer)
}

async function admitFeedbackMachine(tx: Prisma.TransactionClient, deps: FeedbackDeps,
  { writer, link }: DeliverySubject) {
  const env = await tx.devEnvironment.findFirst({ where: { id: link.environmentId,
    organizationId: writer.organizationId, teamId: writer.teamId, instanceId: writer.intent.instanceId } })
  return !!env && !await devThreadAdmission(tx, deps.encryption, env, writer.taskId, null, {
    id: writer.id, active: liveDevThreadStates.some(value => value === link.state),
  })
}

const prepare = async (deps: FeedbackDeps, scope: FeedbackScope) =>
  await deps.seam.prepare?.({ trigger: scope.workTrigger, workId: scope.writer.workId }) ?? scope.workTrigger

async function admitted(tx: Prisma.TransactionClient, deps: FeedbackDeps, scope: FeedbackScope,
  prepared: TicketWorkTrigger | undefined) {
  if (!prepared || !await admitFeedbackMachine(tx, deps, scope)) return false
  try {
    await consumeTicketWorkOwner(tx, prepared, scope.writer.projectId, scope.writer.workId)
    return true
  } catch (error) {
    if (!scopeUnconfirmed(error)) throw error
    return false
  }
}

function candidateOf(request: FeedbackRequest, scope: FeedbackScope, state: FeedbackState): FeedbackCandidate {
  if (request.generation !== scope.source.generation || request.launchRevision !== scope.launchRevision
    || request.workRevision !== scope.workRevision) return 'changed'
  if (state.status !== 'confirmed' || !state.snapshot) return 'unverified'
  return observationDigest(request.snapshot) === observationDigest(state.snapshot) ? 'current' : 'changed'
}

const reference = (key: string) => `\nNessie delivery reference ${key}.`
const turnDigest = (writerId: string, request: FeedbackRequest) =>
  digest({ sessionId: writerId, requestKey: request.key, message: request.message })

const issueReservation = (tx: Prisma.TransactionClient, writerId: string, request: FeedbackRequest) =>
  tx.devTicketWriter.update({ where: { id: writerId },
    data: { pendingTurn: request.key, pendingDigest: turnDigest(writerId, request) } })

const releaseReservation = (tx: Prisma.TransactionClient, writerId: string, key: string) =>
  tx.devTicketWriter.updateMany({ where: { id: writerId, pendingTurn: key },
    data: { pendingTurn: null, pendingDigest: null } })

async function armFeedbackRequest(deps: FeedbackDeps, claim: FeedbackClaim, observation: FeedbackObservation,
  prepared: TicketWorkTrigger) {
  const { live, changes, deliveredSnapshot } = observation
  const { writer } = live
  const key = randomUUID()
  return deps.db.$transaction(async tx => {
    await lockFeedbackAdmission(tx, claim, live)
    const fresh = await readDeliveryScope(tx, deps, claim)
    if (!fresh || fresh.parked || fresh.writer.pendingTurn || !sameFeedbackScope(live, fresh)
      || !await admitted(tx, deps, fresh, prepared)) return
    const state = stateOf(fresh)
    if (state.outbox || state.status !== 'confirmed' || !state.snapshot || !state.historyId) return
    const delivery = await tx.agentTriggerDelivery.findFirst({ where: { id: state.historyId, source: feedbackSource,
      triggerId: claim.repositoryTriggerId, status: 'pending' }, select: { id: true } })
    if (!delivery) return
    const outbox: FeedbackRequest = { phase: 'armed', key, historyId: delivery.id, triggerId: claim.repositoryTriggerId,
      generation: live.source.generation, launchRevision: live.launchRevision, workRevision: live.workRevision,
      snapshot: state.snapshot, deliveredSnapshot,
      message: repositoryFeedbackMessage(writer, state.snapshot, changes) + reference(key) }
    const payload: TicketTriggerDeliveryPayload = { eventType: 'repository_feedback', devThreadLinkId: writer.id,
      taskId: writer.taskId, workId: writer.workId, originKind: 'system', wakeReason: 'repository_feedback',
      outcome: 'follow', untrusted: true }
    const wake = await tx.agentTriggerDelivery.create({ data: { triggerId: live.workTrigger.id,
      launchRevision: live.workRevision, source: feedbackSource, payload, dedupeKey: `feedback-wake:${delivery.id}`,
      status: 'pending' }, select: { id: true } })
    const outcome = await deps.seam.wakeTicketWork(tx, {
      trigger: prepared, deliveryId: wake.id, workId: writer.workId,
      task: { id: writer.taskId, projectId: writer.projectId },
      reason: 'repository_feedback', untrusted: true, machineLess: false, resumes: false,
      event: { id: delivery.id, eventType: 'repository_feedback', kind: 'workflow', createdAt: new Date(), described: {
        summary: 'Pull request feedback for the original T3 writer',
        text: 'Nessie confirmed changes on this ticket’s pull request and queued a notice for its original T3 writer. '
          + 'The repository trigger has the delivery record. This wake supplies no approval or new work authority.',
      } },
    })
    if (outcome.outcome === 'refused') throw new Error('Ticket feedback wake no longer applies')
    await tx.agentTriggerDelivery.update({ where: { id: wake.id }, data: { status: 'delivered', deliveredAt: new Date() } })
    await issueReservation(tx, writer.id, outbox)
    await save(tx, claim, { ...state, outbox })
    return outbox
  })
}

async function finishWithoutTurn(tx: Prisma.TransactionClient, writerId: string, state: FeedbackState,
  request: FeedbackRequest, next: 'absent' | 'refused' | 'superseded') {
  await releaseReservation(tx, writerId, request.key)
  if (next === 'superseded') {
    await updateHistory(tx, request.historyId, 'superseded')
    if (state.historyId === request.historyId) delete state.historyId
    delete state.outbox
  } else {
    state.outbox = { ...request, phase: next, lookupAfter: undefined }
  }
}

async function startDispatch(deps: FeedbackDeps, claim: FeedbackClaim, subject: DeliverySubject,
  request: FeedbackRequest, thread: FeedbackThread, prepared: TicketWorkTrigger | undefined) {
  return deps.db.$transaction(async tx => {
    await lockFeedbackAdmission(tx, claim, subject, request.triggerId)
    const row = await tx.devTicketWriter.findFirst({ where: { id: claim.id, feedbackClaim: claim.token } })
    const state = stateSchema.parse(row?.feedbackState ?? {})
    const current = state.outbox
    if (!row || current?.key !== request.key || current.phase === 'dispatching'
      || row.pendingTurn !== (current.phase === 'armed' ? request.key : null)) return
    const live = await readDeliveryScope(tx, deps, claim)
    const sameTrigger = !!live && request.triggerId === claim.repositoryTriggerId
    const candidate = sameTrigger ? candidateOf(current, live, state) : 'changed'
    const readiness = live?.parked || (thread === 'ready' && row.lastRunId !== subject.writer.lastRunId)
      ? 'blocked' : thread
    const allowed = sameTrigger && readiness === 'ready' && candidate === 'current' && await admitted(tx, deps, live, prepared)
    const authority = sameTrigger ? allowed ? 'valid' : 'unconfirmed' : 'revoked'
    const next = feedbackTransition({ phase: current.phase, authority, candidate, thread: readiness })
    if (next === 'wait') return
    if (next === 'superseded' || next === 'absent') {
      await finishWithoutTurn(tx, subject.writer.id, state, current, next)
      await save(tx, claim, state)
      return
    }
    if (next !== 'armed' && next !== 'dispatching') return
    // Re-arm an existing notice without a second wake. A definitive refusal is
    // a different attempt; a proven absent response can reuse the original key.
    const key = current.phase === 'refused' ? randomUUID() : current.key
    const message = current.message.slice(0, -reference(current.key).length) + reference(key)
    const dispatch = { ...current, key, message, phase: 'dispatching' as const, lookupAfter: undefined }
    if (next === 'armed') await issueReservation(tx, subject.writer.id, dispatch)
    await save(tx, claim, { ...state, outbox: dispatch })
    return dispatch
  })
}

async function readFeedbackReceipt(client: DevT3Client, { writer, link }: DeliverySubject,
  request: FeedbackRequest): Promise<Receipt> {
  const threadId = link.threadId!
  let afterPosition = request.lookupAfter
  for (let index = 0; index < 12; index++) {
    const page = await client.read(threadId, { limit: 100, afterPosition }, request.message.length + 1).catch(error => {
      if (error instanceof DevT3Refusal && error.code === 'thread_not_found') return null
      throw error
    })
    if (!page) return { kind: 'absent', terminal: true }
    if (page.thread.projectId !== writer.intent.t3ProjectId) return { kind: 'unconfirmed' }
    const item = page.items.find(item => item.type === 'user_message' && !item.textTruncated
      && item.text === request.message && item.runId && item.messageId)
    const run = item && page.recentRuns?.find(run => run.runId === item.runId)
    if (item?.messageId && item.runId) return { kind: 'accepted', value: {
      threadId, runId: item.runId, messageId: item.messageId, status: run?.status ?? 'queued', delivery: 'queued',
    } }
    const possible = page.items.some(item => item.type === 'user_message' && item.messageId && item.runId
      && item.textTruncated && item.text && request.message.startsWith(item.text))
    if (possible) return { kind: 'unconfirmed', afterPosition }
    if (!page.hasMore) {
      return { kind: 'absent', terminal: !!page.thread.movedTo || page.thread.archived || page.thread.settled }
    }
    if (page.nextPosition === null || page.nextPosition <= (afterPosition ?? -1)) break
    afterPosition = page.nextPosition
  }
  return { kind: 'unconfirmed', afterPosition }
}

async function settleFeedback(deps: FeedbackDeps, claim: FeedbackClaim, subject: DeliverySubject,
  request: FeedbackRequest, client: DevT3Client, receipt: Receipt) {
  const { writer, link } = subject
  const scope = receipt.kind === 'accepted' ? await readDeliveryScope(deps.db, deps, claim) : undefined
  const prepared = scope && await prepare(deps, scope)
  const interrupt = await deps.db.$transaction(async tx => {
    await lockFeedbackAdmission(tx, claim, subject, request.triggerId)
    const row = await tx.devTicketWriter.findFirst({ where: { id: writer.id, feedbackClaim: claim.token } })
    const state = stateSchema.parse(row?.feedbackState ?? {})
    const current = state.outbox
    if (!row || current?.key !== request.key || current.phase !== 'dispatching') return false
    if (receipt.kind === 'unconfirmed') {
      current.lookupAfter = receipt.afterPosition
      await save(tx, claim, state)
      return false
    }
    const live = await readDeliveryScope(tx, deps, claim)
    // A verified rotation of the same repository remains a live binding for a
    // receipt. It admits a fresh notice only against the new revision.
    const bound = !!live && request.triggerId === claim.repositoryTriggerId
    const authorized = !!live && bound && (receipt.kind !== 'accepted'
      || await admitted(tx, deps, live, prepared))
    const candidate = bound ? candidateOf(current, live, state) : 'changed'
    const next = feedbackTransition({ phase: current.phase, authority: authorized ? 'valid' : 'revoked',
      candidate,
      thread: receipt.kind === 'absent' && receipt.terminal ? 'terminal' : 'blocked', receipt: receipt.kind })
    if (receipt.kind === 'accepted') {
      // Only a fresh run started by our own project notice has a proven audience.
      // Finding the message after a lost reply proves delivery, not who started the run.
      const sent = receipt.value
      const share = receipt.direct && sent.delivery === 'started' && authorized && candidate === 'current'
        && scope && live && !live.parked && sameFeedbackScope(scope, live) && !writer.workUnitId
        && sent.threadId === live.writer.sessionId && live.link.credentialDigest === link.credentialDigest
        && live.writer.lastRunId === writer.lastRunId && sent.runId !== writer.lastRunId
        && await projectTurn(tx, live.writer)
        && !await tx.devTicketTurn.count({ where: { writerId: writer.id, runId: sent.runId } })
      const audience = { basis: [{ scopeType: 'project', scopeId: writer.projectId }],
        privateSources: [], delegationIds: [] }
      await settleDevThreadSend(tx, { writerId: writer.id, requestKey: request.key,
        digest: turnDigest(writer.id, request), sent, allowRetiredReceipt: !authorized,
        receipt: { ...sent, repositoryFeedback: true, ...(share ? { audience } : {}) } })
      if (next === 'interrupt') {
        await tx.devTicketWriter.updateMany({ where: { id: writer.id, releasedAt: null, withdrawnAt: null },
          data: { withdrawnAt: new Date(), checkedAt: null } })
        await finishWithoutTurn(tx, writer.id, state, current, 'superseded')
      } else {
        await updateHistory(tx, request.historyId, 'sent')
        await recordFeedbackEvent(tx, writer, request.triggerId, { ...history({ writer }, 'sent'),
          state: request.deliveredSnapshot.state })
        await tx.agentTrigger.updateMany({ where: { id: request.triggerId, launchRevision: request.launchRevision },
          data: { lastFiredAt: new Date() } })
        state.notified = request.deliveredSnapshot
        delete state.outbox
      }
    } else if (next === 'absent' || next === 'refused' || next === 'superseded') {
      await finishWithoutTurn(tx, writer.id, state, current, next)
    }
    await save(tx, claim, state)
    return next === 'interrupt'
  })
  if (interrupt && receipt.kind === 'accepted') {
    await client.interrupt(link.threadId!, writer.id + '/' + request.key + '/withdrawn/' + receipt.value.runId)
  }
}

async function threadReadiness(
  deps: FeedbackDeps,
  live: FeedbackScope,
  client: DevT3Client,
  subject: DeliverySubject,
): Promise<FeedbackThread> {
  const { writer, link } = subject
  const page = await client.read(link.threadId!, { limit: 1 }, 10).catch(error => {
    if (error instanceof DevT3Refusal && error.code === 'thread_not_found') return null
    throw error
  })
  if (!page) return 'terminal'
  const synced = await followThreadConfig(deps.db, writer, link, live.route, page, deps.encryption)
  if (synced.changed) {
    Object.assign(writer, synced.writer)
    Object.assign(live.writer, synced.writer)
    Object.assign(link, synced.link)
  }
  const normalized = await clearProvenStalePendingPage(deps.db, client, writer, page)
  const { thread } = normalized
  if (thread.projectId !== writer.intent.t3ProjectId || thread.worktreePath !== writer.worktree
    || !thread.worktreePath || thread.branch !== writer.branch || thread.providerInstanceId !== writer.intent.provider
    || thread.model !== writer.intent.choice.model
    || thread.movedTo || thread.archived || thread.settled) return 'terminal'
  const candidateTail = idleBehindCancelledQueue(writer, normalized)
  const cancelledTail = candidateTail && (await coordinationSession(deps.db, writer))?.kind !== 'session'
    ? candidateTail : null
  // A held queue entry or silent background turn may exist only in recentRuns.
  if (thread.pendingRequestCount || thread.activeRunId
    || (!cancelledTail && (pendingRun(normalized) || thread.latestRunId !== writer.lastRunId))
    || thread.readOnly || thread.snoozed) return 'blocked'
  if (cancelledTail ? cancelledTail.status === 'completed'
    : thread.status === 'completed' || thread.status === 'idle') return 'ready'
  // Only the repository feedback queue can pass the writer's own PR watch.
  // Keep the watch live and retain the busy fence for review and settlement.
  if (!thread.solePullWatch || !writer.prNumber || !writer.lastRunId || thread.threadId !== link.threadId
    || thread.pullRequests?.[0]?.url.toLowerCase() !== writerPullRequestUrl(writer).toLowerCase()) return 'blocked'
  const turns = page.recentRuns?.filter(run => run.runId === writer.lastRunId)
  return turns?.length === 1 && turns[0]?.startedAt && turns[0].status === 'completed'
    && turns[0].providerInstanceId === writer.intent.provider && turns[0].model === writer.intent.choice.model
    ? 'ready' : 'blocked'
}

export async function handleFeedbackDelivery(deps: FeedbackDeps, claim: FeedbackClaim, writer: TicketWriter,
  observation: FeedbackObservation | undefined) {
  const row = await deps.db.devTicketWriter.findFirst({ where: { id: writer.id, feedbackClaim: claim.token } })
  const state = stateSchema.parse(row?.feedbackState ?? {})
  const pending = state.outbox
  const live = observation?.live
  if (!pending && (!observation?.changes.count || !state.historyId || writer.pendingTurn || live?.parked)) return
  const link = live?.link ?? await deps.db.devThreadLink.findUnique({ where: { id: writer.id } })
  if (!link?.threadId || !scopedLink(writer, link)) {
    if (pending && pending.phase !== 'dispatching') await deps.db.$transaction(async tx => {
      await lockFeedback(tx, claim, writer, pending.triggerId)
      const row = await tx.devTicketWriter.findFirst({ where: { id: writer.id, feedbackClaim: claim.token } })
      const current = stateSchema.parse(row?.feedbackState ?? {})
      if (current.outbox?.key !== pending.key || current.outbox.phase === 'dispatching') return
      await finishWithoutTurn(tx, writer.id, current, pending, 'superseded')
      await save(tx, claim, current)
    })
    return
  }
  const subject = { writer, link }
  if (pending?.phase === 'dispatching') {
    const connection = await deps.connect(deps.db, deps.resolver, writer.organizationId, writer.intent.instanceId, null)
    if (connection.credentialDigest !== link.credentialDigest) return
    return settleFeedback(deps, claim, subject, pending, connection.client,
      await readFeedbackReceipt(connection.client, subject, pending))
  }

  if (!live || !observation || live.parked) {
    if (pending) await startDispatch(deps, claim, subject, pending, 'blocked', undefined)
    return
  }
  const releaseUnsent = () => pending?.phase === 'armed'
    ? startDispatch(deps, claim, subject, pending, 'blocked', undefined) : undefined
  let connection: Awaited<ReturnType<FeedbackDeps['connect']>> | null = null
  try {
    connection = await deps.connect(deps.db, deps.resolver, writer.organizationId,
      writer.intent.instanceId, live.workTrigger.id)
  } catch (error) {
    if (!pending && error instanceof DevT3Error) {
      const moved = await followHandedOffSession({
        db: deps.db, writer, link, route: live.route, readRoutes: deps.routes(deps.db),
        resolver: deps.resolver, connect: deps.connect, encryption: deps.encryption,
        triggerId: live.workTrigger.id, ownerUserId: null,
      })
      if (moved) {
        Object.assign(writer, moved.writer)
        Object.assign(live.writer, moved.writer)
        Object.assign(link, moved.link)
        live.route = moved.route
        connection = { client: moved.client, credentialDigest: moved.credentialDigest }
      }
    }
    if (!connection) {
      await releaseUnsent()
      throw error
    }
  }
  if (connection.credentialDigest !== link.credentialDigest) {
    await releaseUnsent()
    return
  }
  let { client } = connection
  let thread = await threadReadiness(deps, live, client, subject).catch(async error => {
    await releaseUnsent()
    throw error
  })
  if (!pending && thread === 'terminal') {
    const moved = await followHandedOffSession({
      db: deps.db, writer, link, route: live.route, readRoutes: deps.routes(deps.db),
      resolver: deps.resolver, connect: deps.connect, encryption: deps.encryption,
      triggerId: live.workTrigger.id, ownerUserId: null,
    })
    if (moved) {
      Object.assign(writer, moved.writer)
      Object.assign(live.writer, moved.writer)
      Object.assign(link, moved.link)
      live.route = moved.route
      client = moved.client
      thread = await threadReadiness(deps, live, client, subject).catch(async error => {
        await releaseUnsent()
        throw error
      })
    }
  }
  if (!pending && thread !== 'ready') return
  const prepared = await prepare(deps, live)
  const armed = pending ?? await armFeedbackRequest(deps, claim, observation, prepared)
  if (!armed || deps.abort.aborted) return
  const request = await startDispatch(deps, claim, subject, armed, thread, prepared)
  if (!request || deps.abort.aborted) return
  const receipt: Receipt = await client.send(link.threadId, request.message, writer.id + '/' + request.key, 'queue')
    .then<Receipt, Receipt>(value => ({ kind: 'accepted', value, direct: true }), error => {
      if (error instanceof DevT3Refusal) return { kind: 'refused' }
      throw error
    })
  await settleFeedback(deps, claim, subject, request, client, receipt)
}
