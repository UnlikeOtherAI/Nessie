import { readProgress, persistProgress } from './workflow-progress.js'
import { classifyTicketQuestions } from '../run/dev-ticket-question-classifier.js'
import { areProvenStaleQuestions, readProvenStalePendingIds } from '../run/dev-ticket-stale-pending.js'
import { coordinationSession, endChildNotices, ensureQuestionQueue,
  protectedRequests, recordCoordinationObservations } from '../run/dev-ticket-coordination.js'
import { checkQueuedContribution, deliverTicketCoordination } from '../run/dev-ticket-coordination-delivery.js'
import { missingPrivateNotice, notifyTicketDecisions } from '../run/dev-ticket-coordination-notice.js'
import type { DecisionModelClient, EncryptionKeyRingInput, HumanAuthorityAdmission, PgRealtimeTransport } from '@nessie/runtime'
import { retrySetupCards } from '../run/execute/approval-suspend.js'
import { followSession } from '../run/dev-ticket-follow.js'
import { followThreadConfig } from '../run/dev-ticket-config.js'
import { followHandedOffSession } from '../run/dev-ticket-handoff.js'
import { currentWriter, finishedBehindQueue, readWriter, recordThreadEvidence,
  threadEvidence } from '../run/dev-ticket-writer.js'
import { ticketWorkspaces, type WorkspaceReader } from '../run/dev-ticket-workspace.js'
import { reconcileTicketImports } from './ticket-import-settlement.js'
import { rememberTicketChildren } from './ticket-session-history.js'
import { priorTicketChildren } from './ticket-child-history.js'
import { reconcileTicketWriters } from './dev-ticket-reconcile.js'
import { z } from 'zod'
import { createHash } from 'node:crypto'
import { Prisma, type DevThreadLink, type PrismaClient } from '@prisma/client'
import { projectInTeamWhere } from '@nessie/db'
import { liveDevThreadStates } from '@nessie/executor-manage'
import {
  createMcpSecretResolver, DevT3Error, DevT3Refusal, devT3Connection, devThreadGrantees, observeDevThread, t3TurnBusy,
  activeTicketTurn, queuedBehindWriter, saveT3GroupState, ticketChildApprovals, ticketTimeline, type SecretResolver,
} from '@nessie/mcp-manage'
import { TicketChangedStoredConfigSchema, type TicketTriggerDeliveryPayload } from '@nessie/schemas'
import { lockTicketForWork } from '@nessie/team-admin'
import type { WorkerSweepDeps } from '../worker-runtime-types.js'
import { lockTicketDeliveryTrigger } from './ticket-wake-lock.js'
import { createTicketWorkSeam } from './ticket-work.js'
import type { TicketWorkSeam, TicketWorkTrigger } from './ticket-work-seam.js'

const intervalMs = 10_000
type Candidate = { id: string; workId: string; instanceId: string; triggerId: string }

// Only the work record that launched this thread can receive its requests. An
// interactive PA thread, or a new assignment of the same ticket, is not a match.
// A null claim time makes a check eligible now, but only a durable hint, a
// changed turn or pending coordination can wake an idle specialist session.
export const claimDevThreadChecks = (db: PrismaClient, now: Date, workId?: string,
  signal?: string) => db.$queryRaw<Candidate[]>`
  WITH due AS (
    SELECT l.id, w.id AS work_id, e.instance_id, w.trigger_id
    FROM dev_thread_links l
    JOIN dev_environments e ON e.id = l.environment_id AND e.organization_id = l.organization_id
      AND e.team_id = l.team_id AND e.instance_id IS NOT NULL
    JOIN runs r ON r.id = l.run_id AND r.agent_id = l.agent_id
    JOIN agent_ticket_work w ON w.id = r.ticket_work_id AND w.thread_id = r.thread_id
      AND w.agent_id = l.agent_id AND w.task_id = l.task_id AND w.project_id = l.project_id
      AND w.organization_id = l.organization_id AND w.status = 'active' AND w.ended_at IS NULL
    JOIN agent_triggers t ON t.id = w.trigger_id AND t.agent_id = w.agent_id AND t.id = r.trigger_id
      AND t.enabled AND t.status = 'active' AND t.type = 'ticket_changed'
    LEFT JOIN dev_ticket_writers dw ON dw.id = l.id
    WHERE l.thread_id IS NOT NULL AND dw.withdrawn_at IS NULL AND dw.released_at IS NULL
      AND ((dw.pending_turn IS NULL AND (l.request_hint_at IS NOT NULL
        OR l.state IN (${Prisma.join(liveDevThreadStates)})
        OR dw.last_wake IS DISTINCT FROM dw.last_run_id
        OR (l.state = 'idle' AND dw.id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM dev_ticket_coordination assigned
            WHERE assigned.writer_id = l.id AND assigned.kind = 'session')
          AND (l.request_check_at IS NULL OR l.request_check_at < ${new Date(now.getTime() - 60_000)}))))
        OR EXISTS (
          SELECT 1 FROM dev_ticket_coordination c
          WHERE c.writer_id = l.id AND c.team_id = l.team_id AND c.work_id = w.id
            AND c.kind IN ('session', 'questions') AND c.status = 'open'
            AND (dw.pending_turn IS NOT NULL OR EXISTS (
              SELECT 1 FROM dev_ticket_coordination q WHERE q.writer_id = c.writer_id
                AND q.generation = c.generation AND q.status IN ('ready', 'sending')))))
      ${workId ? Prisma.sql`AND w.id = ${workId}::uuid` : Prisma.empty}
      ${signal ? Prisma.sql`AND l.id = ${signal}::uuid AND l.request_check_at IS NULL AND l.request_hint_at IS NOT NULL` : Prisma.empty}
      AND (l.request_check_at IS NULL OR l.request_check_at <= ${new Date(now.getTime() - intervalMs)})
    ORDER BY l.request_check_at NULLS FIRST, l.id LIMIT 8 FOR UPDATE OF l SKIP LOCKED
  )
  UPDATE dev_thread_links l SET request_check_at = ${now} FROM due WHERE l.id = due.id
  RETURNING l.id, due.work_id AS "workId", due.instance_id AS "instanceId", due.trigger_id AS "triggerId"
`

const permitted = async (db: Prisma.TransactionClient, link: DevThreadLink, candidate: Candidate) => {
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
}

export async function checkDevThreadRequest(db: PrismaClient, initialCandidate: Candidate, resolver: SecretResolver,
  seam: TicketWorkSeam, connect = devT3Connection, routes: WorkspaceReader = ticketWorkspaces(db),
  coordination?: CoordinationSweep) {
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
  if (coordinated && coordinated.status !== 'open') return
  if (coordinated && writer && coordination) await checkQueuedContribution({
    prisma: db, writer, link, session: coordinated, humanAuthority: coordination.humanAuthority,
  })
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
    if (!(error instanceof DevT3Error) || !await tryFollowHandoff()) throw error
    credentialDigest = link.credentialDigest
  }
  if (writer && credentialDigest !== link.credentialDigest) return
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
    raw = await client.read(link.threadId!, { limit: 100, afterPosition: link.pollPosition ?? undefined }, 50)
    if ((raw.thread.movedTo || raw.thread.archived || raw.thread.settled || raw.thread.readOnly)
      && await tryFollowHandoff(raw.thread.movedTo)) {
      raw = await client.read(link.threadId!, { limit: 100, afterPosition: link.pollPosition ?? undefined }, 50)
    }
  } catch (error) {
    const lost = error instanceof DevT3Error || (error instanceof DevT3Refusal && error.code === 'thread_not_found')
    if (!lost || !await tryFollowHandoff()) throw error
    raw = await client.read(link.threadId!, { limit: 100, afterPosition: link.pollPosition ?? undefined }, 50)
  }
  if (!raw.thread.movedTo && !raw.thread.archived) unresolved = undefined
  if (raw.thread.movedTo && !unresolved) return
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
  if (writer?.lastRunId && (queued || thread.latestRunId !== writer.lastRunId || unresolved
    || thread.pullRequests?.length)) {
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
        if (await tx.devThreadLink.count({ where: fence })) await endChildNotices(tx, writer.id, 'closed')
      })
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
  const awaiting = !unresolved && writer && activeTicketTurn(effectivePage, writer.lastRunId)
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
        if (row.verdict === 'approval' && row.key.startsWith('protected:')) protectedKeys.push(row.key)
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
    if (confirm.thread.activeRunId !== writer.lastRunId
      || (confirm.thread.latestRunId ?? null) !== (thread.latestRunId ?? null)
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
  // A completed parent can still have children doing real work. Only the
  // current writer's final receipt (or explicit closure) ends supervision.
  const finished = !unresolved && !raw.hasMore && writer?.lastRunId && !t3TurnBusy(effectiveThread)
    ? page.recentRuns?.find(r => r.runId === writer.lastRunId
      && ['completed', 'failed', 'cancelled', 'interrupted', 'rolled_back'].includes(r.status))?.status
        ?? (closed ? 'closed' : undefined)
    : undefined
  if (unresolved) requestIds.splice(0, requestIds.length, 'import:' + unresolved)
  if (finished && writer) requestIds.push('turn:' + writer.lastRunId)
  let observedSignal = false
  await db.$transaction(async tx => {
    if (approvalKeys.size || requestIds.length || coordinated || progress || children.size) {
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
    observed.push(...approvalKeys, ...protectedKeys)
    const quiet = !unresolved && !queued && !completedPrior && writer
      && await persistProgress(tx, writer, effectivePage, progress)
    if (quiet) observed.push(quiet)
    if (finished) await tx.$executeRaw`UPDATE dev_ticket_writers SET last_wake = last_run_id WHERE id = ${id}::uuid`
    observedSignal = true
    if (!observed.length) return
    // The delivery and the work-thread wake commit together. A failed dispatch
    // rolls back both, so the next observation can retry while it is pending.
    const payload: TicketTriggerDeliveryPayload = { eventType: 't3_request', devThreadLinkId: id,
      taskId, workId, wakeReason: 't3_request', originKind: 'system', outcome: 'follow' }
    const dedupe = (key: string) => 't3:' + createHash('sha256').update(JSON.stringify([id, key])).digest('hex')
    const deliveries = await tx.agentTriggerDelivery.createManyAndReturn({
      data: observed.map(requestId => ({ triggerId, source: 'session', payload, status: 'pending' as const,
        dedupeKey: dedupe(requestId),
        launchRevision: current.launchRevision })), skipDuplicates: true, select: { id: true, dedupeKey: true },
    })
    const [delivery] = deliveries
    if (!delivery) return
    const child = [...approvalKeys].some(key => deliveries.some(d => d.dedupeKey === dedupe(key)))
    const approval = protectedKeys.some(key => deliveries.some(d => d.dedupeKey === dedupe(key)))
    const outcome = await seam.wakeTicketWork(tx, {
      trigger: prepared, task: { id: taskId, projectId }, workId, deliveryId: delivery.id,
      reason: 't3_request', machineLess: false, resumes: false, untrusted: false,
      event: { id, kind: 'workflow', eventType: 't3_request', createdAt: new Date(), described: {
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
          : finished && writer?.intent.unconfirmedMoveRun === writer?.lastRunId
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
      } },
    })
    if (outcome.outcome === 'refused') throw new Error('Ticket work changed during T3 notification')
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

export function startDevThreadRequests(deps: Pick<WorkerSweepDeps,
  'prisma' | 'pgListener' | 'encryptionKeyRing' | 'abortSignal' | 'humanAuthorityAdmission' | 'realtimeTransport' | 'modelClient'>) {
  const { prisma, abortSignal } = deps
  const resolver = createMcpSecretResolver(prisma, deps.encryptionKeyRing)
  const seam = createTicketWorkSeam(prisma, deps.humanAuthorityAdmission)
  let running = false
  let queued = false
  let stopped = false
  // Maintenance can wait on a remote Computer. A permission request must not queue behind it.
  const maintenance = (run: () => Promise<unknown>, label: string) => {
    let busy = false
    return () => {
      if (busy || stopped || abortSignal.aborted) return
      busy = true
      void run().catch(() => console.warn('[worker.dev-thread] ' + label + ' pending'))
        .finally(() => { busy = false })
    }
  }
  const imports = maintenance(() => reconcileTicketImports(prisma, resolver, deps.encryptionKeyRing), 'imports')
  const writers = maintenance(() => reconcileTicketWriters(prisma, resolver, deps.encryptionKeyRing), 'writers')
  const cards = maintenance(() => retrySetupCards(deps), 'setup cards')
  const check = async (row: Candidate) => {
    try { await checkDevThreadRequest(prisma, row, resolver, seam, devT3Connection, ticketWorkspaces(prisma), {
      ring: deps.encryptionKeyRing, classifier: deps.modelClient.decisionModel,
      humanAuthority: deps.humanAuthorityAdmission, realtimeTransport: deps.realtimeTransport,
    }) }
    catch (error) {
      console.warn('[worker.dev-thread] request check failed', { linkId: row.id,
        reason: error instanceof DevT3Error ? error.state : error instanceof Error ? error.name : 'unknown' })
    }
  }
  // Reserve independent slots for notifications. A slow poll cannot hold up a
  // different writer. The row claim coalesces duplicate signals across workers.
  const signals = new Set<string>()
  let checking = 0
  const pump = () => {
    while (!stopped && !abortSignal.aborted && checking < 8 && signals.size) {
      const id = signals.values().next().value!
      signals.delete(id)
      checking++
      void claimDevThreadChecks(prisma, new Date(), undefined, id)
        .then(([row]) => row && check(row))
        .catch(() => console.warn('[worker.dev-thread] request notification pending'))
        .finally(() => { checking--; pump() })
    }
  }
  const signal = (id: string) => {
    if (signals.size >= 512 || !z.string().uuid().safeParse(id).success) return
    signals.add(id)
    pump()
  }
  const tick = async () => {
    if (stopped || abortSignal.aborted) return
    if (running) { queued = true; return }
    running = true
    try {
      const batch = await claimDevThreadChecks(prisma, new Date())
      await Promise.all(batch.map(check))
    } catch {
      console.warn('[worker.dev-thread] unable to claim request checks')
    } finally {
      running = false
      if (queued) { queued = false; void tick() }
    }
  }
  const wake = () => { void tick() }
  const unsubscribe = deps.pgListener.subscribe('nessie_t3_ticket_request', signal, { onReconnect: wake })
  const timer = setInterval(() => {
    wake()
    writers()
    imports()
    cards()
  }, intervalMs)
  timer.unref()
  return () => {
    stopped = true
    clearInterval(timer)
    unsubscribe()
  }
}
