import { readProgress, persistProgress } from './workflow-progress.js'
import { classifyTicketQuestions } from '../run/dev-ticket-question-classifier.js'
import { coordinationSession, recordCoordinationObservations } from '../run/dev-ticket-coordination.js'
import { checkQueuedContribution, deliverTicketCoordination } from '../run/dev-ticket-coordination-delivery.js'
import { notifyTicketDecisions } from '../run/dev-ticket-coordination-notice.js'
import type { DecisionModelClient, EncryptionKeyRingInput, HumanAuthorityAdmission, PgRealtimeTransport } from '@nessie/runtime'
import { retrySetupCards } from '../run/execute/approval-suspend.js'
import { currentWriter, readWriter, recordThreadEvidence } from '../run/dev-ticket-writer.js'
import { ticketWorkspaces, type WorkspaceReader } from '../run/dev-ticket-workspace.js'
import { reconcileTicketWriters } from './dev-ticket-reconcile.js'
import { createHash } from 'node:crypto'
import { Prisma, type DevThreadLink, type PrismaClient } from '@prisma/client'
import { projectInTeamWhere } from '@nessie/db'
import { liveDevThreadStates } from '@nessie/executor-manage'
import {
  createMcpSecretResolver, devT3Connection, devThreadGrantees, observeDevThread, ticketTimeline, type SecretResolver,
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
export const claimDevThreadChecks = (db: PrismaClient, now: Date, workId?: string) => db.$queryRaw<Candidate[]>`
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
      AND ((dw.pending_turn IS NULL AND (l.state IN (${Prisma.join(liveDevThreadStates)})
        OR dw.last_wake IS DISTINCT FROM dw.last_run_id)) OR EXISTS (
          SELECT 1 FROM dev_ticket_coordination c
          WHERE c.writer_id = l.id AND c.team_id = l.team_id AND c.work_id = w.id
            AND c.kind = 'session' AND c.status = 'open'))
      ${workId ? Prisma.sql`AND w.id = ${workId}::uuid` : Prisma.empty}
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

export async function checkDevThreadRequest(db: PrismaClient, candidate: Candidate, resolver: SecretResolver,
  seam: TicketWorkSeam, connect = devT3Connection, routes: WorkspaceReader = ticketWorkspaces(db),
  coordination?: CoordinationSweep) {
  const { id, workId, triggerId, instanceId } = candidate
  const link = await db.devThreadLink.findUnique({ where: { id } })
  if (!link?.threadId) return
  const current = await permitted(db, link, candidate)
  if (!current) return
  const config = TicketChangedStoredConfigSchema.parse(current.config)
  const { agentId, organizationId, taskId, projectId } = link
  const trigger: TicketWorkTrigger = { agentId, organizationId, id: triggerId, config,
    targetChannelId: current.targetChannelId }
  const prepared = await seam.prepare?.({ trigger, workId }) ?? trigger
  if (prepared.ownerPreparationError) throw prepared.ownerPreparationError
  const writer = await readWriter(db, id)
  if (writer) await currentWriter(db, writer, link, routes)
  const coordinated = writer && await coordinationSession(db, writer)
  if (coordinated && coordinated.status !== 'open') return
  if (coordinated && writer && coordination) await checkQueuedContribution({
    prisma: db, writer, link, session: coordinated, humanAuthority: coordination.humanAuthority,
  })
  const { client, credentialDigest } = await connect(db, resolver, organizationId, instanceId, triggerId)
  if (writer && credentialDigest !== link.credentialDigest) return
  const drain = async () => {
    if (!writer || !coordinated || !coordination) return
    await deliverTicketCoordination({ prisma: db, writer, link, session: coordinated, client, routes, ...coordination })
    await notifyTicketDecisions({ prisma: db, humanAuthority: coordination.humanAuthority,
      realtimeTransport: coordination.realtimeTransport }, writer, link, coordinated, routes)
  }
  if (coordinated && writer?.pendingTurn) return drain()
  // Request identity and status suffice. Never include a prompt, answer, secret
  // or command in the delivery, work thread, or worker logs.
  const raw = await client.read(link.threadId, { limit: 100, afterPosition: link.pollPosition ?? undefined }, 50)
  const page = await ticketTimeline(db, link, raw)
  const pending = coordinated && writer && page.thread.activeRunId === writer.lastRunId
    && page.thread.pendingRequestCount > 0
    ? await client.pendingQuestions(link.threadId) : []
  const classified = coordinated && writer
    ? await classifyTicketQuestions(db, client, writer, link, coordinated, pending, coordination?.classifier)
    : new Map()
  const { snapshot, requestIds } = observeDevThread(link, page)
  // A separate one-page delta, never the backwards log reader. Supervision
  // runs only for active sessions without a pending human question.
  const progress = writer?.workUnitId && page.thread.activeRunId && page.thread.activeRunId === writer.lastRunId
    && !raw.hasMore && !page.thread.pendingRequestCount
    ? await readProgress(db, client, writer, link, raw.nextPosition ?? link.pollPosition ?? 0,
        coordination?.classifier, coordination?.humanAuthority).catch(() => [])
    : []
  const finished = !raw.hasMore && writer && !page.thread.activeRunId && page.thread.latestRunId === writer.lastRunId
    ? page.recentRuns?.find(r => r.runId === writer.lastRunId
      && ['completed', 'failed', 'cancelled', 'interrupted', 'rolled_back'].includes(r.status)) : undefined
  if (finished && writer) requestIds.push('turn:' + writer.lastRunId)
  const fence = { id, threadId: link.threadId, turnKey: link.turnKey, requestCheckAt: link.requestCheckAt,
    updatedAt: link.updatedAt }
  await db.$transaction(async tx => {
    if (requestIds.length || coordinated || progress.length) {
      await lockTicketDeliveryTrigger(tx, triggerId)
      await lockTicketForWork(tx, taskId)
    }
    const fresh = await permitted(tx, link, candidate)
    if (!fresh || fresh.launchRevision !== current.launchRevision) return
    if (writer) {
      await currentWriter(tx, writer, link, routes, true)
      if ((page.thread.latestRunId ?? null) !== writer.lastRunId) return
      await recordThreadEvidence(tx, writer, page)
    }
    const updated = await tx.devThreadLink.updateMany({ where: fence, data: {
      ...snapshot, pollPosition: raw.nextPosition ?? link.pollPosition,
    } })
    if (!updated.count) return
    const active = writer && coordinated ? await coordinationSession(tx, writer) : null
    const observed = active && writer
      ? await recordCoordinationObservations(tx, writer, active, page, pending, classified, finished?.status)
      : requestIds
    const concerns = await persistProgress(tx, progress)
    if (concerns.length) observed.push('monitor:' + writer?.lastRunId + ':' + (raw.nextPosition ?? link.pollPosition) + ':' + concerns.join(','))
    if (!observed.length) return
    if (finished) await tx.$executeRaw`UPDATE dev_ticket_writers SET last_wake = last_run_id WHERE id = ${id}::uuid`
    // The delivery and the work-thread wake commit together. A failed dispatch
    // rolls back both, so the next observation can retry while it is pending.
    const payload: TicketTriggerDeliveryPayload = { eventType: 't3_request', devThreadLinkId: id,
      taskId, workId, wakeReason: 't3_request', originKind: 'system', outcome: 'follow' }
    const deliveries = await tx.agentTriggerDelivery.createManyAndReturn({
      data: observed.map(requestId => ({ triggerId, source: 'session', payload, status: 'pending' as const,
        dedupeKey: 't3:' + createHash('sha256').update(JSON.stringify([id, requestId])).digest('hex'),
        launchRevision: current.launchRevision })), skipDuplicates: true, select: { id: true },
    })
    const [delivery] = deliveries
    if (!delivery) return
    const outcome = await seam.wakeTicketWork(tx, {
      trigger: prepared, task: { id: taskId, projectId }, workId, deliveryId: delivery.id,
      reason: 't3_request', machineLess: false, resumes: false, untrusted: false,
      event: { id, kind: 'workflow', eventType: 't3_request', createdAt: new Date(), described: {
        summary: concerns.length ? 'Check T3 session progress' : finished ? 'T3 Code finished a turn' : 'T3 Code needs an answer',
        text: concerns.length ? `Progress alert in linked session ${id}: ${concerns.join(', ')}. `
          + 'Check the latest activity and question the approach or steer the same open writer if appropriate. '
          + 'This observation grants no permission to start work, approve, merge or change policy.'
          : active ? `Check the coordinated session ${id} with dev_thread_coordinate. `
          + 'Read only the needed result or engineering question and decide what the writer needs next.'
          : finished ? `Read the result of linked session ${id} with dev_thread_read. Keep this writer for repairs.`
          : `T3 Code needs an answer in linked session ${id}. Read it with dev_thread_read before acting. `
          + 'Notify the person now about any approval, secret or decision only they can provide. '
          + 'They answer in T3 Code. Never send credentials or grant approval on their behalf.',
      } },
    })
    if (outcome.outcome === 'refused') throw new Error('Ticket work changed during T3 notification')
    const deliveredAt = new Date()
    await tx.agentTriggerDelivery.updateMany({ where: { id: { in: deliveries.map(d => d.id) } },
      data: { status: 'delivered', deliveredAt } })
    await tx.agentTrigger.update({ where: { id: triggerId }, data: { lastFiredAt: deliveredAt } })
  })
  if (!raw.hasMore) await drain()
}

export function startDevThreadRequests(deps: Pick<WorkerSweepDeps,
  'prisma' | 'encryptionKeyRing' | 'abortSignal' | 'humanAuthorityAdmission' | 'realtimeTransport' | 'modelClient'>) {
  const { prisma, abortSignal } = deps
  const resolver = createMcpSecretResolver(prisma, deps.encryptionKeyRing)
  const seam = createTicketWorkSeam(prisma, deps.humanAuthorityAdmission)
  let running = false
  const tick = async () => {
    if (abortSignal.aborted || running) return
    running = true
    try {
      await reconcileTicketWriters(prisma, resolver)
      await retrySetupCards(deps)
      const batch = await claimDevThreadChecks(prisma, new Date())
      await Promise.all(batch.map(async row => {
        try { await checkDevThreadRequest(prisma, row, resolver, seam, devT3Connection, ticketWorkspaces(prisma), {
          ring: deps.encryptionKeyRing, classifier: deps.modelClient.decisionModel,
          humanAuthority: deps.humanAuthorityAdmission,
          realtimeTransport: deps.realtimeTransport,
        }) }
        catch { console.warn('[worker.dev-thread] request check failed', { linkId: row.id }) }
      }))
    } catch {
      console.warn('[worker.dev-thread] unable to claim request checks')
    } finally {
      running = false
    }
  }
  const timer = setInterval(() => { void tick() }, intervalMs)
  timer.unref()
  return () => clearInterval(timer)
}
