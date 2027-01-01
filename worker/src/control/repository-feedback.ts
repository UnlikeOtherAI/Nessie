import { reconcileMergedTicket, wakeForBlockedConflict } from './ticket-merge-reconciliation.js'
import { refreshUnitChecks } from '../run/workflow-unit-authority.js'
import { Prisma } from '@prisma/client'
import type { RepositoryFeedbackHistory } from '@nessie/schemas'
import { DeliveryShaSchema } from '@nessie/schemas'
import { checkTicketLiveVerification } from '@nessie/team-admin'
import { readWriter, type TicketWriter } from '../run/dev-ticket-writer.js'
import type { TicketWorkspace } from '../run/dev-ticket-workspace.js'
import { feedbackChanges, observationDigest, retainNotifiedFeedback, retainUnverified,
  writerPullRequestUrl } from '../run/repository-feedback-changes.js'
import { readRepositoryFeedback, type RepositoryFeedbackSnapshot } from '../run/repository-feedback-read.js'
import { forgejoDeploymentContainsMerge } from '../run/forgejo-deployment-ancestry.js'
import { handleFeedbackDelivery, readDeliveryScope } from './repository-feedback-delivery.js'
import {
  claimRepositoryFeedback, expireRepositoryHints, feedbackSource, lockFeedback,
  readFeedbackRepository, sameFeedbackScope, settleRepositoryHints, type FeedbackClaim, type FeedbackScope,
} from './repository-feedback-scope.js'
import {
  history, recordFeedbackEvent, save, stateOf, stateSchema, updateHistory, type FeedbackDeps,
} from './repository-feedback-records.js'

export { repositoryFeedbackDependencies } from './repository-feedback-records.js'
export { lockFeedbackAdmission } from './repository-feedback-delivery.js'

async function forgejoDeliveryReceipt(
  tx: Prisma.TransactionClient, writer: TicketWriter, remote: RepositoryFeedbackSnapshot
) {
  if (writer.intent.repository.provider !== 'forgejo') return {}
  const { deliveryReceipt } = await tx.agentTicketWork.findUniqueOrThrow({ where: { id: writer.workId },
    select: { deliveryReceipt: true } })
  const receipt = deliveryReceipt && !Array.isArray(deliveryReceipt) && typeof deliveryReceipt === 'object' ? deliveryReceipt : {}
  const retained = { ...receipt }
  delete retained['forgejoLiveMerge']
  const sha = remote.state === 'merged' && DeliveryShaSchema.safeParse(remote.mergeCommit).data
  return { deliveryReceipt: { ...retained,
    ...(sha ? { forgejoLiveMerge: { sha, pullRequestUrl: writerPullRequestUrl(writer) } } : {}) } }
}

function prChecksUpdate(provider: string, snapshot: RepositoryFeedbackSnapshot) {
  const verified = Object.values(snapshot.checks)
  const counts = {
    passed: verified.filter(check => check.state === 'passed').length,
    failed: verified.filter(check => check.state === 'failed').length,
    pending: verified.filter(check => check.state === 'pending' || check.state === 'unknown').length,
  }
  const hasActionsCoverage = provider === 'github'
    && !snapshot.incomplete.includes('actions')
    && !snapshot.incomplete.includes('statuses')
    && verified.some(check => check.kind === 'action')
  const incompleteCI = snapshot.incomplete.some(lane =>
    lane === 'actions' || lane === 'statuses' || (lane === 'checks' && !hasActionsCoverage))
  return {
    lastPrState: snapshot.state.toUpperCase(),
    prSeenAt: new Date(),
    lastChecks: incompleteCI && !counts.failed ? Prisma.DbNull : counts,
  }
}

export async function recordFeedbackObservation(deps: FeedbackDeps, claim: FeedbackClaim, scope: FeedbackScope,
  remote: RepositoryFeedbackSnapshot | undefined, readAfter?: string) {
  return deps.db.$transaction(async tx => {
    await lockFeedback(tx, claim, scope.writer)
    const live = await readDeliveryScope(tx, deps, claim)
    if (!live || !sameFeedbackScope(scope, live)) return
    await refreshUnitChecks(tx, live.writer, live.source.provider, String(live.source.generation), remote)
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
        if (live.writer.workUnitId) await tx.workUnit.update({ where: { id: live.writer.workUnitId,
          generation: live.writer.generation }, data: { lastChecks: Prisma.DbNull } })
        else await tx.agentTicketWork.update({ where: { id: live.writer.workId }, data: { lastChecks: Prisma.DbNull } })
      }
      state.status = 'unverified'
      await save(tx, claim, state)
      return
    }
    const snapshot = retainUnverified(remote, state.snapshot)
    const previous = state.snapshot
    const verifiedInline = remote.forgejoInlineCursor !== undefined
      ? new Set(Object.keys(remote.discussion).filter(key => key.startsWith('inline:'))) : undefined
    const changes = feedbackChanges(snapshot, state.notified, claim.createdAt, verifiedInline)
    const deliveredSnapshot = retainNotifiedFeedback(remote, state.notified)
    if (live.parked) await wakeForBlockedConflict(tx, live.writer, snapshot, state)
    if (snapshot.conflicts === 'clear') delete state.conflictWake
    if (snapshot.state === 'merged' && !live.writer.workUnitId) {
      await reconcileMergedTicket(tx, live.writer, snapshot, state)
      // A terminal PR needs a ticket decision, never another coding turn.
      changes.count = 0
    }
    // Establish a quiet baseline for healthy new work. A later status transition
    // is still actionable even when the baseline never needed a T3 turn.
    if (changes.count === 0 && !state.outbox) state.notified = deliveredSnapshot
    const changed = !previous || observationDigest(previous) !== observationDigest(snapshot)
    if (changed || !sameConnection || state.status !== 'confirmed' || changes.count > 0 && !state.historyId) {
      await addHistory(history(live, snapshot.incomplete.length ? 'partial' : changes.count ? 'waiting' : 'observed',
        { snapshot, changed: changes.count, objections: changes.objections.length }), changes.count > 0)
    }
    if (changed || state.status !== 'confirmed' || (live.writer.intent.repository.provider === 'forgejo' && remote.state === 'merged')) {
      const data = prChecksUpdate(live.writer.intent.repository.provider, snapshot)
      if (live.writer.workUnitId) await tx.workUnit.update({ where: { id: live.writer.workUnitId,
        generation: live.writer.generation }, data })
      else await tx.agentTicketWork.update({ where: { id: live.writer.workId }, data: {
        ...data, ...await forgejoDeliveryReceipt(tx, live.writer, remote),
      } })
    }
    state.status = 'confirmed'
    state.snapshot = snapshot
    await save(tx, claim, state)
    await settleRepositoryHints(tx, claim, live, snapshot.head, snapshot.incomplete.length > 0)
    return { live, state, changes, deliveredSnapshot }
  })
}

async function loadFeedback(deps: FeedbackDeps, claim: FeedbackClaim, writer: TicketWriter,
  route: TicketWorkspace, options: { stateOnly?: boolean; inlineCursor?: string | null } = {}) {
  let readAfter = 0
  const remote = await deps.host(route).then(host => readRepositoryFeedback(writer, host, { ...options,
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
  const prUrl = writerPullRequestUrl(writer)
  const activeWorkWhere = {
    id: writer.workId, projectId: writer.projectId, status: 'active' as const, endedAt: null,
    pullRequestUrl: prUrl, task: { archivedAt: null, startGeneration: writer.generation },
  }
  const [currentWork, currentRow] = await Promise.all([
    writer.workUnitId ? null : deps.db.agentTicketWork.findFirst({ where: activeWorkWhere, select: { id: true } }),
    deps.db.devTicketWriter.findUnique({ where: { id: writer.id }, select: { feedbackState: true } }),
  ])
  const priorState = stateSchema.parse(currentRow?.feedbackState ?? {})
  const trackOpenCi = !writer.workUnitId && !!currentWork && (priorState.snapshot?.state ?? 'open') === 'open'
  const { remote, readAfter } = await loadFeedback(deps, claim, writer, route,
    trackOpenCi ? { inlineCursor: priorState.snapshot?.forgejoInlineCursor } : { stateOnly: true })
  await deps.db.$transaction(async tx => {
    await lockFeedback(tx, claim, writer)
    const row = await tx.devTicketWriter.findFirst({ where: { id: writer.id, feedbackClaim: claim.token,
      prNumber: writer.prNumber, OR: [{ withdrawnAt: { not: null } }, { releasedAt: { not: null } }] },
      select: { feedbackState: true } })
    const fresh = await readFeedbackRepository(tx, claim, writer)
    if (!row || fresh?.launchRevision !== repository.launchRevision
      || fresh?.source.generation !== repository.source.generation) return
    const activeWork = !writer.workUnitId
      && await tx.agentTicketWork.findFirst({ where: activeWorkWhere, select: { id: true } })
    const state = stateSchema.parse(row.feedbackState ?? {})
    state.readAfter = readAfter
    if (trackOpenCi && activeWork && !remote) {
      state.status = 'unverified'
      await tx.agentTicketWork.updateMany({
        where: { id: writer.workId, projectId: writer.projectId, status: 'active', endedAt: null,
          pullRequestUrl: prUrl },
        data: { lastChecks: Prisma.DbNull },
      })
      await save(tx, claim, state)
      return
    }
    const snapshot = remote && trackOpenCi ? retainUnverified(remote, state.snapshot) : remote
    if (snapshot) await reconcileMergedTicket(tx, writer, snapshot, state)
    if (snapshot?.state === 'merged' && state.mergeWake === snapshot.mergeCommit) state.status = 'confirmed'
    const stateChanged = !!snapshot
      && (state.snapshot?.state !== snapshot.state || state.snapshot.mergeCommit !== snapshot.mergeCommit)
    const ciChanged = !!snapshot && trackOpenCi && !!activeWork
      && (!state.snapshot || observationDigest(state.snapshot) !== observationDigest(snapshot)
        || state.status !== 'confirmed')
    if (stateChanged && snapshot) {
      const payload = history({ writer }, 'observed', { snapshot, changed: 1, objections: 0 })
      await tx.agentTriggerDelivery.create({ data: { triggerId: claim.repositoryTriggerId,
        launchRevision: fresh.launchRevision, source: feedbackSource, subjectKey: writer.id, payload,
        status: 'delivered', deliveredAt: new Date() } })
      await recordFeedbackEvent(tx, writer, claim.repositoryTriggerId, payload)
    }
    if ((stateChanged || ciChanged) && snapshot) {
      if (writer.workUnitId) await tx.workUnit.updateMany({
        where: { id: writer.workUnitId, generation: writer.generation, pullRequestUrl: prUrl },
        data: { lastPrState: snapshot.state.toUpperCase(), prSeenAt: new Date() },
      })
      else await tx.agentTicketWork.updateMany({
        where: { id: writer.workId, projectId: writer.projectId, pullRequestUrl: prUrl },
        data: {
          ...(trackOpenCi ? prChecksUpdate(writer.intent.repository.provider, snapshot)
            : { lastPrState: snapshot.state.toUpperCase(), prSeenAt: new Date() }),
          ...await forgejoDeliveryReceipt(tx, writer, snapshot),
        },
      })
      state.snapshot = snapshot
    }
    // Always persist the refreshed snapshot on retired open-PR tracking so check run IDs
    // (excluded from observationDigest) stay current for already-notified CI comparisons.
    if (snapshot && trackOpenCi && activeWork) {
      state.snapshot = snapshot
      if (snapshot.state !== 'merged') state.status = 'confirmed'
    }
    await save(tx, claim, state)
    if (snapshot) {
      await settleRepositoryHints(tx, claim, { ...fresh, writer }, snapshot.head,
        trackOpenCi && snapshot.incomplete.length > 0)
    }
  })
}

export async function reconcileRepositoryFeedback(deps: FeedbackDeps, claim: FeedbackClaim) {
  if (deps.abort.aborted) return
  const writer = await readWriter(deps.db, claim.id)
  if (!writer) return
  const scope = await readDeliveryScope(deps.db, deps, claim)
  let observation: Awaited<ReturnType<typeof recordFeedbackObservation>>
  const state = scope && stateOf(scope)
  if (scope && state && (!state.readAfter || state.readAfter <= claim.checkedAt.toISOString())) {
    const { remote, readAfter } = await loadFeedback(deps, claim, scope.writer, scope.route,
      { inlineCursor: state.snapshot?.forgejoInlineCursor })
    observation = await recordFeedbackObservation(deps, claim, scope, remote, readAfter)
  }
  if (deps.abort.aborted) return
  const live = observation?.live ?? scope
  if (live && writer.intent.repository.provider === 'forgejo'
    && (observation?.state.snapshot ?? state?.snapshot)?.state === 'merged') {
    await checkTicketLiveVerification(deps.db, { taskId: writer.taskId, workId: writer.workId,
      expectedTeamId: writer.teamId, expectedProjectId: writer.projectId,
      ...(observation ? { includesMerge: (deployed: string, merged: string) => deps.host(live.route)
        .then(host => forgejoDeploymentContainsMerge(host, live.route.repository.repository, merged, deployed))
        .catch(() => false) } : {}),
      validateSource: async tx => {
        const fresh = await readDeliveryScope(tx, deps, claim)
        if (!fresh || !sameFeedbackScope(live, fresh)) throw new Error('Repository feedback scope changed during live verification.')
      },
    }).catch(() => { console.warn('[ticket-work] Forgejo deployment check deferred', writer.workId) })
  }
  await handleFeedbackDelivery(deps, claim, writer, observation)
  if (!scope && (writer.releasedAt || writer.withdrawnAt)) await reconcileRetiredFeedback(deps, claim, writer)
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
