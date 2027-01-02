import { createHash, randomUUID } from 'node:crypto'
import type { DevThreadLink, Prisma, PrismaClient } from '@prisma/client'
import { projectInTeamWhere } from '@nessie/db'
import {
  devThreadGrantees, t3TurnBusy, t3WorkInFlight, type DevT3Client, type DevT3ReadPage, type ticketTimeline,
} from '@nessie/mcp-manage'
import type { TicketTriggerDeliveryPayload } from '@nessie/schemas'
import { lockTicketForWork } from '@nessie/team-admin'
import type { TicketWriter } from '../run/dev-ticket-writer.js'
import { describeThreadWake, dispatchThreadWake } from './dev-thread-wake.js'
import { lockTicketDeliveryTrigger } from './ticket-wake-lock.js'
import type { TicketWorkSeam, TicketWorkTrigger } from './ticket-work-seam.js'

const TERMINAL_RUN_STATUSES = new Set(['completed', 'failed', 'cancelled', 'interrupted', 'rolled_back'])
const HARD_STOP_STATUSES = new Set(['failed', 'cancelled', 'interrupted', 'rolled_back'])
const TERMINAL_THREAD_STATUSES = new Set(['completed', 'failed', 'cancelled', 'interrupted', 'rolled_back', 'idle'])
const MAX_DRAIN_PAGES = 6

export type SessionStopDetection = {
  reason: string
  withPendingRequests: boolean
}

/**
 * Drain up to `maxPages` advancing activity pages in a single poll so long turns
 * (>100 items) reach their terminal state in one cycle instead of stalling for
 * multiple poll intervals. Stops immediately if `nextPosition` fails to advance.
 */
export async function readThreadPages(
  client: Pick<DevT3Client, 'read'>,
  threadId: string,
  afterPosition: number | null,
  maxPages = MAX_DRAIN_PAGES,
): Promise<Awaited<ReturnType<DevT3Client['read']>>> {
  let cursor = afterPosition ?? undefined
  let page = await client.read(threadId, { limit: 100, afterPosition: cursor }, 50)
  if (!page.hasMore) return page
  const items = [...page.items]
  for (let i = 1; i < maxPages && page.hasMore; i++) {
    const next = page.nextPosition
    if (next == null || (cursor !== undefined && next <= cursor)) break
    cursor = next
    const more = await client.read(threadId, { limit: 100, afterPosition: cursor }, 50)
    items.push(...more.items)
    page = { ...more, items }
  }
  return page
}

/**
 * Detect when a ticket writer's T3 session has stopped for ANY reason:
 * - completed / failed / cancelled / interrupted / rolled_back in recentRuns
 * - archived / settled (`closed`) or `readOnly`
 * - fallback to terminal/idle thread status when `lastRunId` rolled off `recentRuns`
 * - hard stop (`failed`/`cancelled`/`interrupted`/`rolled_back`/`closed`/`read_only`/`idle`)
 *   even when `pendingRequestCount > 0` (leaving `completed` + pending requests to
 *   the visibility-gated `pendingResultKey` path).
 */
export function detectSessionStop(
  page: Awaited<ReturnType<typeof ticketTimeline>>,
  writer: Pick<TicketWriter, 'lastRunId'> | null | undefined,
  options: { unresolved: boolean; closed: boolean; hasMore: boolean },
): SessionStopDetection | undefined {
  const runId = writer?.lastRunId
  if (options.unresolved || !runId) return undefined
  const { thread } = page
  if (t3WorkInFlight(thread)) return undefined
  const run = page.recentRuns?.find(r => r.runId === runId)
  const runStatus = run && TERMINAL_RUN_STATUSES.has(run.status) ? run.status : undefined
  // Only fall back to thread status when the recorded run is absent from recentRuns.
  const threadTerminal = !run && !thread.activeRunId && thread.latestRunId === runId
    && TERMINAL_THREAD_STATUSES.has(thread.status) ? thread.status : undefined

  if (!t3TurnBusy(thread)) {
    if (options.hasMore) {
      if (runStatus && HARD_STOP_STATUSES.has(runStatus)) return { reason: runStatus, withPendingRequests: false }
      if (options.closed) return { reason: 'closed', withPendingRequests: false }
      if (thread.readOnly) return { reason: 'read_only', withPendingRequests: false }
      return undefined
    }
    const reason = runStatus ?? (options.closed ? 'closed' : thread.readOnly ? 'read_only' : threadTerminal)
    return reason ? { reason, withPendingRequests: false } : undefined
  }

  // Pending requests must never hide a session that already crashed, stopped, or closed.
  if (thread.pendingRequestCount > 0 && !thread.activeRunId) {
    if (runStatus && HARD_STOP_STATUSES.has(runStatus)) return { reason: runStatus, withPendingRequests: true }
    if (options.closed) return { reason: 'closed', withPendingRequests: true }
    if (thread.readOnly) return { reason: 'read_only', withPendingRequests: true }
    if (!run && thread.latestRunId === runId && (HARD_STOP_STATUSES.has(thread.status) || thread.status === 'idle')) {
      return { reason: thread.status, withPendingRequests: true }
    }
  }
  return undefined
}

/**
 * When an unadopted outside turn took over the physical thread, never read or
 * disclose its activity. Still detect structural hard stops, closure, read-only
 * state, or pending requests so the ticket agent is woken to inspect/recover.
 */
export function detectOutsideTurnStop(thread: DevT3ReadPage['thread']): string | undefined {
  if (thread.archived || thread.settled) return 'closed'
  if (thread.readOnly) return 'read_only'
  if (thread.pendingRequestCount > 0) return 'outside_pending_request'
  if (!thread.activeRunId && !t3WorkInFlight(thread) && HARD_STOP_STATUSES.has(thread.status)) {
    return 'outside_' + thread.status
  }
  return undefined
}

export type DevThreadCandidate = { id: string; workId: string; instanceId: string; triggerId: string }

export const permittedDevThread = async (
  db: Prisma.TransactionClient, link: DevThreadLink, candidate: DevThreadCandidate,
) => {
  const { agentId, organizationId, teamId, projectId, taskId } = link
  const { instanceId, triggerId, workId } = candidate
  const current = await db.agentTicketWork.findFirst({
    where: {
      id: workId, agentId, organizationId, projectId, taskId, triggerId, status: 'active', endedAt: null,
      runs: { some: { id: link.runId, agentId, triggerId } },
      trigger: { is: { enabled: true, agentId, status: 'active', type: 'ticket_changed' } },
    },
    select: {
      threadId: true, runs: { where: { id: link.runId }, select: { threadId: true } },
      trigger: { select: { config: true, targetChannelId: true, launchRevision: true } },
    },
  })
  if (!current?.trigger || current.runs[0]?.threadId !== current.threadId) return
  if (!await db.devEnvironment.count({ where: { id: link.environmentId,
    organizationId, teamId, instanceId } })) return
  if (!await db.task.count({ where: { id: taskId, projectId, organizationId, archivedAt: null,
    project: { is: { deletedAt: null, ...projectInTeamWhere(teamId, null) } } } })) return
  if (!(await devThreadGrantees(db, instanceId, organizationId)).includes(agentId)) return
  return current.trigger
}

export async function clearLossState(db: PrismaClient | Prisma.TransactionClient, linkId: string): Promise<void> {
  await db.$executeRaw`DELETE FROM dev_thread_loss_state WHERE link_id = ${linkId}::uuid`
}

/**
 * Wake-only notification for transport loss, credential rotation, unresolved moves,
 * or outside hard stops. Never mutates devThreadLink state or timestamps (leaving
 * terminal state and retirement strictly to the reconciler and healthy polls).
 * Tracks the outage episode and consecutive failure count in Postgres
 * (`dev_thread_loss_state`) so multiple replicas share threshold state and API
 * refreshes (`lastCheckedAt`) never mint spurious episodes.
 */
export async function dispatchSessionLossWake(
  db: PrismaClient,
  input: {
    id: string
    workId: string
    taskId: string
    projectId: string
    triggerId: string
    launchRevision: string
    prepared: TicketWorkTrigger
    seam: TicketWorkSeam
    dedupePart: string
    reason: string
    minFailures?: number
    verifyFence: (tx: Prisma.TransactionClient) => Promise<boolean>
  },
): Promise<'delivered' | 'duplicate' | 'below_threshold' | 'skipped'> {
  let outcome: 'delivered' | 'duplicate' | 'below_threshold' | 'skipped' = 'skipped'
  await db.$transaction(async tx => {
    await lockTicketDeliveryTrigger(tx, input.triggerId)
    await lockTicketForWork(tx, input.taskId)
    if (!await input.verifyFence(tx)) return
    const thresholded = (input.minFailures ?? 0) > 0
    const [state] = await tx.$queryRaw<Array<{ episodeId: string; failureCount: number }>>`
      INSERT INTO dev_thread_loss_state (link_id, episode_id, failure_reason, failure_count, updated_at)
      VALUES (${input.id}::uuid, ${randomUUID()}::uuid, ${input.reason}, ${thresholded ? 1 : 0}, CURRENT_TIMESTAMP)
      ON CONFLICT (link_id) DO UPDATE SET
        failure_count = dev_thread_loss_state.failure_count + ${thresholded ? 1 : 0},
        failure_reason = EXCLUDED.failure_reason,
        updated_at = CURRENT_TIMESTAMP
      RETURNING episode_id::text AS "episodeId", failure_count AS "failureCount"
    `
    if (!state) return
    if (input.minFailures && state.failureCount < input.minFailures) {
      outcome = 'below_threshold'
      return
    }
    const dedupeReason = thresholded ? 'thresholded_failure' : input.reason
    const dedupeKey = 't3:' + createHash('sha256')
      .update(JSON.stringify([input.id, 'session-lost:' + state.episodeId + ':' + input.dedupePart + ':'
        + dedupeReason]))
      .digest('hex')
    const payload: TicketTriggerDeliveryPayload = {
      eventType: 't3_request', devThreadLinkId: input.id,
      taskId: input.taskId, workId: input.workId, wakeReason: 't3_request',
      originKind: 'system', outcome: 'follow',
    }
    const [delivery] = await tx.agentTriggerDelivery.createManyAndReturn({
      data: [{
        triggerId: input.triggerId, source: 'session', payload, status: 'pending' as const,
        dedupeKey, launchRevision: input.launchRevision,
      }],
      skipDuplicates: true,
      select: { id: true },
    })
    if (!delivery) {
      outcome = 'duplicate'
      return
    }
    const sent = await dispatchThreadWake(tx, [delivery.id], false, () => input.seam.wakeTicketWork(tx, {
      trigger: input.prepared, task: { id: input.taskId, projectId: input.projectId },
      workId: input.workId, deliveryId: delivery.id,
      reason: 't3_request', machineLess: false, resumes: false, untrusted: false,
      event: {
        id: input.id, kind: 'workflow', eventType: 't3_request', createdAt: new Date(),
        described: describeThreadWake({
          id: input.id, unresolved: false, child: false, approval: false, quiet: false,
          moved: false, active: false, pull: false, onlyPull: false, sessionLost: input.reason,
        }),
      },
    }))
    if (!sent) return
    const deliveredAt = new Date()
    await tx.agentTriggerDelivery.update({ where: { id: delivery.id }, data: { status: 'delivered', deliveredAt } })
    await tx.agentTrigger.update({ where: { id: input.triggerId }, data: { lastFiredAt: deliveredAt } })
    outcome = 'delivered'
  })
  return outcome
}
