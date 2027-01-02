import { allowsAdvisoryWake, describeThreadWake, dispatchThreadWake, createTicketPullInspector, linkedOpenPullMatches, pendingResultKey, pullStatus } from './dev-thread-wake.js'
import { detectOutsideTurnStop, detectSessionStop, dispatchSessionLossWake, readThreadPages } from './dev-thread-stop.js'
import { readProgress, persistProgress } from './workflow-progress.js'
import { classifyTicketQuestions } from '../run/dev-ticket-question-classifier.js'
import { areProvenStaleQuestions, readProvenStalePendingIds } from '../run/dev-ticket-stale-pending.js'
import { coordinationSession, endSupersededNotices, ensureQuestionQueue,
  protectedRequests, recordCoordinationObservations } from '../run/dev-ticket-coordination.js'
import { checkQueuedContribution, deliverTicketCoordination } from '../run/dev-ticket-coordination-delivery.js'
import { missingPrivateNotice, notifyTicketDecisions } from '../run/dev-ticket-coordination-notice.js'
import type { DecisionModelClient, EncryptionKeyRingInput, HumanAuthorityAdmission, PgRealtimeTransport } from '@nessie/runtime'
import { followSession } from '../run/dev-ticket-follow.js'
import { followThreadConfig } from '../run/dev-ticket-config.js'
import { followHandedOffSession } from '../run/dev-ticket-handoff.js'
import { currentWriter, finishedBehindQueue, readWriter, recordThreadEvidence,
  threadEvidence } from '../run/dev-ticket-writer.js'
import { ticketWorkspaces, type WorkspaceReader } from '../run/dev-ticket-workspace.js'
import { rememberTicketChildren } from './ticket-session-history.js'
import { priorTicketChildren } from './ticket-child-history.js'
import { createHash } from 'node:crypto'
import type { DevThreadLink, Prisma, PrismaClient } from '@prisma/client'
import { projectInTeamWhere } from '@nessie/db'
import {
  DevT3Error, DevT3Refusal, devT3Connection, devThreadGrantees, observeDevThread, t3TurnBusy,
  waitingTicketTurn, queuedBehindWriter, saveT3GroupState, ticketChildApprovals, ticketTimeline, type SecretResolver,
} from '@nessie/mcp-manage'
import { TicketChangedStoredConfigSchema, type TicketTriggerDeliveryPayload } from '@nessie/schemas'
import { lockTicketForWork } from '@nessie/team-admin'
import { lockTicketDeliveryTrigger, lockTicketWake } from './ticket-wake-lock.js'
import type { TicketWorkSeam, TicketWorkTrigger } from './ticket-work-seam.js'

export { claimDevThreadChecks, startDevThreadRequests } from './dev-thread-sweep.js'

const UNREACHABLE_WAKE_THRESHOLD = 3
const UNREACHABLE_STALE_MS = 45_000
export type DevThreadCandidate = { id: string; workId: string; instanceId: string; triggerId: string }

const permitted = async (db: Prisma.TransactionClient, link: DevThreadLink, candidate: DevThreadCandidate) => {
  const { agentId, organizationId, teamId, projectId, taskId } = link
  const { instanceId, triggerId, workId } = candidate
  const current = await db.agentTicketWork.findFirst({
    where: { id: workId, agentId, organizationId, projectId, taskId, triggerId, status: 'active', endedAt: null,
      runs: { some: { id: link.runId, agentId, triggerId } },
      trigger: { is: { enabled: true, agentId, status: 'active', type: 'ticket_changed' } } },
    select: { threadId: true, runs: { where: { id: link.runId }, select: { threadId: true } },
      trigger: { select: { config: true, targetChannelId: true, launchRevision: true } } },
  })
  if (!current?.trigger || current.runs[0]?.threadId !== current.threadId) return
  if (!await db.devEnvironment.count({ where: { id: link.environmentId,
    organizationId, teamId, instanceId } })) return
  if (!await db.task.count({ where: { id: taskId, projectId, organizationId, archivedAt: null,
    project: { is: { deletedAt: null, ...projectInTeamWhere(teamId, null) } } } })) return
  if (!(await devThreadGrantees(db, instanceId, organizationId)).includes(agentId)) return
  return current.trigger
}

type CoordinationSweep = {
  ring: EncryptionKeyRingInput
  classifier?: DecisionModelClient
  humanAuthority?: HumanAuthorityAdmission
  realtimeTransport?: PgRealtimeTransport
  unreachableCount?: number
}

export async function checkDevThreadRequest(db: PrismaClient, initialCandidate: DevThreadCandidate, resolver: SecretResolver,
  seam: TicketWorkSeam, connect = devT3Connection, routes: WorkspaceReader = ticketWorkspaces(db),
  coordination?: CoordinationSweep, inspectTicketPull = createTicketPullInspector()) {
  let candidate = initialCandidate
  const { id, workId, triggerId } = candidate
  const initialLink = await db.devThreadLink.findUnique({ where: { id } })
  if (!initialLink?.threadId) return
  let link: DevThreadLink = initialLink
  const current = await permitted(db, link, candidate)
  if (!current) return
  const config = TicketChangedStoredConfigSchema.parse(current.config)
  const { agentId, organizationId, taskId, projectId } = link
  const trigger: TicketWorkTrigger = { agentId, organizationId, id: triggerId, config,
    targetChannelId: current.targetChannelId }
  const prepared = await seam.prepare?.({ trigger, workId }) ?? trigger
  if (prepared.ownerPreparationError) throw prepared.ownerPreparationError
  const writer = await readWriter(db, id)
  let route = writer ? await currentWriter(db, writer, link, routes) : undefined
  let coordinated = writer && await coordinationSession(db, writer)
  // Stopped coordination must not blind the monitor to an unreleased writer's stops or questions.
  if (coordinated && coordinated.status !== 'open') coordinated = null
  if (coordinated && writer && coordination) await checkQueuedContribution({
    prisma: db, writer, link, session: coordinated, humanAuthority: coordination.humanAuthority,
  })
  const wakeSessionLoss = async (reason: string, dedupePart = writer?.lastRunId ?? 'none',
    updateState?: 'failed' | 'closed' | 'unknown') => {
    await dispatchSessionLossWake(db, {
      id, workId, taskId, projectId, triggerId, launchRevision: current.launchRevision, prepared, seam,
      dedupePart, reason, updateState,
      verifyPermitted: async tx => (await permitted(tx, link, candidate))?.launchRevision === current.launchRevision,
    }).catch(() => undefined)
  }
  const shouldWakeUnreachable = () => (coordination?.unreachableCount ?? 0) >= UNREACHABLE_WAKE_THRESHOLD
    || (link.lastCheckedAt !== null && Date.now() - link.lastCheckedAt.getTime() >= UNREACHABLE_STALE_MS)
  let unresolved: string | undefined
  const tryFollowHandoff = async (destination?: { environmentId: string; threadId: string } | null) => {
    if (!writer || coordinated?.kind === 'session' || !route || !coordination?.ring) return false
    const moved = await followHandedOffSession({
      db, writer, link, route, readRoutes: routes, destination, resolver, connect,
      encryption: coordination.ring, triggerId, ownerUserId: null, unresolved: key => { unresolved = key },
    })
    if (!moved) return false
    Object.assign(writer, moved.writer)
    link = moved.link
    candidate = { ...candidate, instanceId: moved.env.instanceId }
    route = await currentWriter(db, writer, link, routes)
    client = moved.client
    return true
  }
  let client!: Awaited<ReturnType<typeof connect>>['client']
  let credentialDigest = ''
  try {
    const connection = await connect(db, resolver, organizationId, candidate.instanceId, triggerId)
    client = connection.client
    credentialDigest = connection.credentialDigest
  } catch (error) {
    if (!(error instanceof DevT3Error) || !await tryFollowHandoff()) {
      if (error instanceof DevT3Error && (error.state === 'signed_out' || shouldWakeUnreachable())) {
        await wakeSessionLoss(error.state, writer?.lastRunId ?? 'none', 'unknown')
      }
      throw error
    }
    credentialDigest = link.credentialDigest
  }
  if (writer && credentialDigest !== link.credentialDigest) {
    await wakeSessionLoss('credential_changed', writer.lastRunId ?? 'none', 'unknown')
    return
  }
  const drain = async (childApproval = false) => {
    if (!writer || !coordinated || !coordination) return
    await deliverTicketCoordination({ prisma: db, writer, link, session: coordinated,
      client, routes, ...coordination })
    await notifyTicketDecisions({ prisma: db, humanAuthority: coordination.humanAuthority,
      realtimeTransport: coordination.realtimeTransport, childApproval }, writer, link, coordinated, routes, client)
  }
  if (coordinated && writer?.pendingTurn) return drain()
  // Request identity and status suffice. Never include a prompt, answer, secret
  // or command in the delivery, work thread, or worker logs.
  let raw: Awaited<ReturnType<typeof client.read>>
  try {
    raw = await readThreadPages(client, link.threadId!, link.pollPosition)
    if ((raw.thread.movedTo || raw.thread.archived || raw.thread.settled || raw.thread.readOnly)
      && await tryFollowHandoff(raw.thread.movedTo)) {
      raw = await readThreadPages(client, link.threadId!, link.pollPosition)
    }
  } catch (error) {
    const missing = error instanceof DevT3Refusal && error.code === 'thread_not_found'
    const lost = error instanceof DevT3Error || missing
    if (!lost || !await tryFollowHandoff()) {
      if (missing) await wakeSessionLoss('thread_not_found', writer?.lastRunId ?? 'none', 'closed')
      else if (error instanceof DevT3Error && (error.state === 'signed_out' || shouldWakeUnreachable())) {
        await wakeSessionLoss(error.state, writer?.lastRunId ?? 'none', 'unknown')
      }
      throw error
    }
    raw = await readThreadPages(client, link.threadId!, link.pollPosition)
  }
  if (!raw.thread.movedTo && !raw.thread.archived) unresolved = undefined
  if (raw.thread.movedTo && !unresolved) {
    await wakeSessionLoss('moved_unresolved', raw.thread.movedTo.environmentId + ':' + raw.thread.movedTo.threadId)
    return
  }
  if (writer && !unresolved) Object.assign(writer, await followSession(db, client, writer, link, raw))
  if (writer && route && !unresolved) {
    const synced = await followThreadConfig(db, writer, link, route, raw, coordination?.ring)
    if (synced.changed) {
      Object.assign(writer, synced.writer)
      link = synced.link
    }
  }
  const visibleRuns = new Set<string>()
  const page = await ticketTimeline(db, link, raw, visibleRuns)
  const { thread } = page
  const fence = { id, threadId: link.threadId, turnKey: link.turnKey, requestCheckAt: link.requestCheckAt,
    updatedAt: link.updatedAt }
  const queued = !!writer && !unresolved && queuedBehindWriter(page, writer.lastRunId)
  const completedPrior = writer && !unresolved && finishedBehindQueue(writer, page)
  // A queued follow-up can hide a wait on the active run. Even a snapshot
  // that we cannot adopt must disqualify the last healthy check.
  if (writer?.lastRunId && (queued || thread.latestRunId !== writer.lastRunId || unresolved)) {
    await db.$executeRaw`UPDATE workflow_progress_cursors p SET activity_at = NULL FROM dev_thread_links l
      WHERE l.id = ${id}::uuid AND p.writer_id = l.id AND p.turn = ${writer.lastRunId}
        AND l.request_check_at IS NOT DISTINCT FROM ${link.requestCheckAt} AND p.activity_at IS NOT NULL`
  }
  if (!unresolved && writer && !queued && !completedPrior && (thread.latestRunId ?? null) !== writer.lastRunId) {
    // A coordinated or workflow writer cannot adopt an outside turn. It can
    // still retire the former turn's notice without reading the new activity.
    const started = thread.activeRunId ? thread.activeRunId === thread.latestRunId
      : page.recentRuns?.some(run => run.runId === thread.latestRunId && !!run.startedAt)
    if (coordinated && started && thread.latestRunId && writer.lastRunId) {
      threadEvidence(writer, page)
      await db.$transaction(async tx => {
        await lockTicketDeliveryTrigger(tx, triggerId)
        await lockTicketForWork(tx, taskId)
        const fresh = await permitted(tx, link, candidate)
        if (!fresh || fresh.launchRevision !== current.launchRevision) return
        await currentWriter(tx, writer, link, routes, true)
        if (await tx.devThreadLink.count({ where: fence })) await endSupersededNotices(tx, writer)
      })
    }
    const outsideStop = detectOutsideTurnStop(thread)
    if (outsideStop) {
      await wakeSessionLoss(outsideStop, thread.latestRunId ?? 'none',
        outsideStop === 'closed' ? 'closed' : outsideStop === 'outside_failed' ? 'failed' : undefined)
    }
    return
  }
  const closed = thread.settled || thread.archived
  const stalePendingIds = !unresolved && writer && !queued && thread.pendingRequestCount > 0
    ? await readProvenStalePendingIds(db, client, writer, thread, page.items,
      { allowActiveRun: true, allowResolvedProtected: true })
    : null
  const effectiveThread = stalePendingIds ? { ...thread, pendingRequestCount: 0 } : thread
  const effectivePage = stalePendingIds ? { ...page, thread: effectiveThread } : page
  const awaiting = !unresolved && writer && waitingTicketTurn(effectivePage, writer.lastRunId)
    && effectiveThread.pendingRequestCount > 0
  let incomplete = false
  const children = new Set<string>()
  const approvals = writer && !unresolved
    ? await ticketChildApprovals(client, page, writer.lastRunId, () => { incomplete = true },
      child => children.add(child)) : []
  const childApproval = approvals.length > 0
  // Even a quiet reviewer needs a ticket link. Save only that relationship
  // behind a queued message, without consuming the signal or moving the cursor.
  const historyOnly = queued && !childApproval && !awaiting
  if (historyOnly && !children.size) return
  if ((awaiting || childApproval) && writer && !coordinated) {
    coordinated = await ensureQuestionQueue(db, writer, link, routes)
  }
  const { snapshot, groupState, requestIds } = observeDevThread(link, writer
    ? { ...effectivePage, items: effectivePage.items.filter(item => item.runId === writer.lastRunId) } : effectivePage)
  const protectedKeys: string[] = []
  const approvalProtectedKeys: string[] = []
  const secretProtectedKeys: string[] = []
  let deliveryPending = false
  // Deliver the owner's private notice before a concurrent free-text question can
  // delay or fail inference. Re-reading a request retries only a missing receipt.
  if (writer && coordinated && coordination && (awaiting || childApproval)) {
    const notices = protectedRequests(writer, coordinated, page, childApproval)
    if (notices.length) {
      const saved = await db.$transaction(async tx => {
        await lockTicketDeliveryTrigger(tx, triggerId)
        await lockTicketForWork(tx, taskId)
        const fresh = await permitted(tx, link, candidate)
        if (!fresh || fresh.launchRevision !== current.launchRevision) return false
        await currentWriter(tx, writer, link, routes, true)
        if ((await coordinationSession(tx, writer))?.status !== 'open'
          || !await tx.devThreadLink.updateMany({ where: fence, data: {
            openUrl: snapshot.openUrl, updatedAt: link.updatedAt,
          } }).then(result => result.count)) return false
        await tx.devTicketCoordination.createMany({ data: notices, skipDuplicates: true })
        return true
      })
      if (!saved) return
      for (const row of notices) {
        if (!row.key.startsWith('protected:')) continue
        if (row.verdict === 'approval') { protectedKeys.push(row.key); approvalProtectedKeys.push(row.key) }
        else if (row.verdict === 'secret') { protectedKeys.push(row.key); secretProtectedKeys.push(row.key) }
      }
      await notifyTicketDecisions({ prisma: db, humanAuthority: coordination.humanAuthority,
        realtimeTransport: coordination.realtimeTransport, childApproval }, writer, link, coordinated, routes, client)
        .catch(() => {
          // A failed private card must not block an independent engineering question.
          deliveryPending = true
          console.warn('[worker.dev-thread] private request notice pending', { linkId: id })
        })
    }
  }
  const pending = awaiting
    ? await client.pendingQuestions(link.threadId!) : []
  if (pending.length && writer) {
    const confirm = await client.read(link.threadId!, { limit: 1 }, 50)
    const sameTurn = confirm.thread.activeRunId === writer.lastRunId
      || (!confirm.thread.activeRunId && confirm.thread.latestRunId === writer.lastRunId)
    if (!sameTurn || (confirm.thread.latestRunId ?? null) !== (thread.latestRunId ?? null)
      || !confirm.thread.pendingRequestCount) {
      return
    }
  }
  if (coordinated && writer && pending.length) {
    await classifyTicketQuestions(db, client, writer, link, coordinated, pending, routes, coordination?.classifier)
  }
  const approvalKeys = new Set(approvals.map(key => 'child-approval:' + key))
  if (writer && !unresolved && !queued && thread.projectId === link.remoteProjectId
    && page.items.some(i => i.type === 'subagent')) {
    for (const child of await client.ticketChildren(thread, page.items)) children.add(child)
  }
  // Historical proofs never change the request cursor or delay a permission
  // signal. The ordinary write below rechecks the assignment and grant.
  // A completed turn can leave a monitor running for hours. It keeps the
  // writer busy for every action, but need not hide an earlier delegation
  // with its own visible origin. Never read the monitor or the review.
  const monitoring = effectiveThread.status === 'completed' && effectiveThread.monitorsOnly === true
    && !effectiveThread.activeRunId && !effectiveThread.pendingRequestCount && !effectiveThread.blockedOnThreadWait
  const canScanHistory = page.latestTurnVisible || (!closed && (!t3TurnBusy(effectiveThread) || monitoring))
  const history = writer && !unresolved && !queued && !link.requestHintAt && !awaiting && !childApproval
    && !raw.hasMore && link.pollPosition !== null
    && (canScanHistory || (!closed && coordinated?.kind !== 'session' && !!thread.activeRunId))
    ? await priorTicketChildren(db, client, writer, link, raw, visibleRuns, {
      ordinary: coordinated?.kind !== 'session', visibleOrIdle: canScanHistory,
    }).catch(() => undefined)
    : undefined
  for (const id of history?.children ?? []) children.add(id)
  const progress = writer && !unresolved && !queued && !completedPrior
    ? await readProgress(db, client, writer, link, effectivePage, coordination?.humanAuthority).catch(() => null)
    : null
  // A completed parent can still have children doing real work. Any terminal stop,
  // crash, cancellation, closure, read-only transition or idle drop ends supervision.
  const stopped = detectSessionStop(effectivePage, writer, { unresolved: !!unresolved, closed, hasMore: raw.hasMore })
  const finished = stopped?.reason
  const stopWithPending = stopped?.withPendingRequests ?? false
  if (unresolved) requestIds.splice(0, requestIds.length, 'import:' + unresolved)
  if (finished && writer) requestIds.push((stopWithPending ? 'stop-pending:' : 'turn:') + writer.lastRunId)
  const pullKey = 'writer:unlinked-pull'
  const dedupe = (key: string) => 't3:' + createHash('sha256').update(JSON.stringify([id, key])).digest('hex')
  const pullState = !unresolved && writer && route && coordinated?.kind !== 'session' && thread.projectId === link.remoteProjectId
    ? await inspectTicketPull(writer, route, page, client, () => allowsAdvisoryWake(db, workId),
      async () => !!await db.agentTriggerDelivery.count({ where: { triggerId, dedupeKey: dedupe(pullKey) } }))
    : pullStatus(thread)
  const pullCandidate = pullState === 'notify'
  const resultCandidate = !unresolved && !finished
    && effectiveThread.status === 'completed' && effectiveThread.pendingRequestCount > 0
  let observedSignal = false
  await db.$transaction(async tx => {
    if (pullCandidate || resultCandidate) {
      await lockTicketDeliveryTrigger(tx, triggerId)
      await lockTicketWake(tx, workId, taskId)
    } else if (approvalKeys.size || requestIds.length || coordinated || progress || children.size) {
      await lockTicketDeliveryTrigger(tx, triggerId)
      await lockTicketForWork(tx, taskId)
    }
    const fresh = await permitted(tx, link, candidate)
    if (!fresh || fresh.launchRevision !== current.launchRevision) return
    if (writer) await currentWriter(tx, writer, link, routes, true)
    if (stalePendingIds && writer
      && !await areProvenStaleQuestions(tx, writer, stalePendingIds, { allowResolvedProtected: true })) return
    const updated = await tx.devThreadLink.updateMany({ where: fence, data: historyOnly ? {
      lastCheckedAt: snapshot.lastCheckedAt, updatedAt: link.updatedAt,
    } : {
      ...(history ? { ticketHistoryScan: history.checkpoint } : {}),
      ...(unresolved ? { state: 'idle' } : snapshot), pollPosition: queued ? link.pollPosition
        : raw.nextPosition ?? link.pollPosition,
    } })
    if (!updated.count) return
    if (groupState && !unresolved) await saveT3GroupState(tx, link, groupState)
    if (writer && children.size) await rememberTicketChildren(tx, writer, link, children, history?.remote)
    if (historyOnly) return
    const active = writer && coordinated ? await coordinationSession(tx, writer) : null
    if (coordinated && active?.status !== 'open') return
    if (!unresolved && writer && !raw.hasMore) await recordThreadEvidence(tx, writer, effectivePage)
    const observed = !unresolved && active && writer
      ? await recordCoordinationObservations(tx, writer, active, effectivePage, pending, finished)
      : requestIds
    // Fallback when T3 reports pendingRequestCount > 0 on our visible turn but the
    // request activity fell before pollPosition or uses an unenumerated request kind.
    if (awaiting && writer?.lastRunId && !pending.length && !protectedKeys.length
      && !approvalKeys.size && !finished && !observed.length) {
      const existing = await tx.devTicketCoordination.count({
        where: { writerId: writer.id, workId: writer.workId, generation: writer.generation,
          runId: writer.lastRunId, kind: 'question', status: { in: ['open', 'human', 'classified'] } },
      })
      if (!existing) observed.push('pending-request:' + writer.lastRunId + ':' + effectiveThread.pendingRequestCount)
    }
    const resultKey = resultCandidate && writer ? await pendingResultKey(tx, writer, effectivePage) : undefined
    observed.push(...approvalKeys, ...protectedKeys)
    const blockingPull = pullState !== 'clear' && !(writer && linkedOpenPullMatches(writer, effectivePage.thread))
    const quiet = !unresolved && !queued && !completedPrior && writer
      && await persistProgress(tx, writer, effectivePage, progress, blockingPull)
    if (quiet) observed.push(quiet)
    // Recheck publication under the writer lock after the remote read.
    const checkPull = pullCandidate && active?.kind !== 'session'
      && await tx.devTicketWriter.count({ where: { id, prNumber: null, pendingTurn: null } })
    if ((checkPull || resultKey) && await allowsAdvisoryWake(tx, workId)) {
      if (checkPull) observed.push(pullKey)
      if (resultKey) observed.push(resultKey)
    }
    if (finished && !stopWithPending) {
      await tx.$executeRaw`UPDATE dev_ticket_writers SET last_wake = last_run_id WHERE id = ${id}::uuid`
    }
    observedSignal = true
    if (!observed.length) return
    // A failed dispatch rolls back the delivery too, allowing the next poll to retry.
    const payload: TicketTriggerDeliveryPayload = { eventType: 't3_request', devThreadLinkId: id,
      taskId, workId, wakeReason: 't3_request', originKind: 'system', outcome: 'follow' }
    const deliveries = await tx.agentTriggerDelivery.createManyAndReturn({
      data: observed.map(requestId => ({ triggerId, source: 'session', payload, status: 'pending' as const,
        dedupeKey: dedupe(requestId),
        launchRevision: current.launchRevision })), skipDuplicates: true, select: { id: true, dedupeKey: true },
    })
    const [delivery] = deliveries
    if (!delivery) return
    const deliveredSet = new Set(deliveries.map(d => d.dedupeKey))
    const pull = deliveredSet.has(dedupe(pullKey))
    const child = [...approvalKeys].some(key => deliveredSet.has(dedupe(key)))
    const approval = approvalProtectedKeys.some(key => deliveredSet.has(dedupe(key)))
    const secret = secretProtectedKeys.some(key => deliveredSet.has(dedupe(key)))
    const humanQuestion = observed.some(key => key.startsWith('human-question:') && deliveredSet.has(dedupe(key)))
    const pendingQuestion = observed.some(key =>
      (key.startsWith('question-pending:') || key.startsWith('pending-request:')) && deliveredSet.has(dedupe(key)))
    const onlyPull = pull && deliveries.length === 1
    const sent = await dispatchThreadWake(tx, delivery.id, onlyPull, () => seam.wakeTicketWork(tx, {
      trigger: prepared, task: { id: taskId, projectId }, workId, deliveryId: delivery.id,
      reason: 't3_request', machineLess: false, resumes: false, untrusted: false,
      event: { id, kind: 'workflow', eventType: 't3_request', createdAt: new Date(),
        described: describeThreadWake({ id, unresolved: !!unresolved, child, approval, secret, humanQuestion,
          pendingQuestion, quiet: !!quiet, finished, stopWithPending,
          moved: !!writer && writer.intent.unconfirmedMoveRun === writer.lastRunId, active: !!active,
          pull, onlyPull, pendingResult: !!resultKey && deliveredSet.has(dedupe(resultKey)) }) },
    }))
    if (!sent) return
    const deliveredAt = new Date()
    await tx.agentTriggerDelivery.updateMany({ where: { id: { in: deliveries.map(d => d.id) } },
      data: { status: 'delivered', deliveredAt } })
    await tx.agentTrigger.update({ where: { id: triggerId }, data: { lastFiredAt: deliveredAt } })
  })
  if (!unresolved && !completedPrior && !historyOnly && (childApproval || !raw.hasMore)) await drain(childApproval)
  // Compare the lease and the signal. A crash, a partial or failed read, or a
  // new request during this check leaves a durable retry for the normal sweep.
  if (link.requestHintAt && observedSignal && !incomplete && !deliveryPending && !unresolved && !raw.hasMore) {
    if (writer && await missingPrivateNotice(db, writer)) return
    await db.$executeRaw`UPDATE dev_thread_links SET request_hint_at = NULL
      WHERE id = ${id}::uuid AND thread_id = ${link.threadId}
        AND request_hint_at = ${link.requestHintAt} AND request_check_at IS NOT DISTINCT FROM ${link.requestCheckAt}`
  }
}
