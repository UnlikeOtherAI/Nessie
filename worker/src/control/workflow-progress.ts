import type { HumanAuthorityAdmission } from '@nessie/runtime'
import { createWorkerHumanAuthority } from '../run/human-authority.js'
import { buildAgentActorContext } from './agent-run-start.js'
import { t3WorkInFlight, ticketTimeline, type DevT3Client } from '@nessie/mcp-manage'
import {
  HumanAuthorizationOriginSchema, TICKET_WORK_PURPOSE, inspectProgress, withActionContext,
  WorkflowGraphV2Schema, type WorkflowCursor,
} from '@nessie/schemas'
import type { DevThreadLink, Prisma, PrismaClient } from '@prisma/client'
import { clearProvenStalePendingPage } from '../run/dev-ticket-stale-pending.js'
import type { TicketWriter } from '../run/dev-ticket-writer.js'

type Page = Awaited<ReturnType<DevT3Client['read']>>
type Position = { afterPosition: number; checkedAt: Date; concern: string | null }
type Notice = {
  writerId: string; turn: string; monitorId: string; workflow?: { id: string; version: number }
  afterPosition: number; concern: 'stall' | null; previous?: Position
}
const activeWriter = (page: Page, turn: string) => page.thread.activeRunId === turn
  && page.thread.latestRunId === turn && page.thread.status === 'running' && !page.thread.pendingRequestCount
  && !page.thread.settled && !page.thread.archived && !page.thread.snoozed && !t3WorkInFlight(page.thread)

/** A writer outside the workflow designer uses the standard quiet interval.
 * A workflow installation must still authorize its own monitors. */
async function watchFor(db: PrismaClient, writer: TicketWriter, link: DevThreadLink) {
  if (!writer.workUnitId) return { monitor: undefined, workflow: undefined }
  const row = await db.workflowRunV2.findFirst({
    where: { taskId: link.taskId, units: { some: { id: writer.workUnitId } }, status: { in: ['running', 'waiting'] },
      revision: { definition: { teamId: link.teamId, organizationId: link.organizationId } },
      installation: { revokedAt: null } },
    include: { revision: true, installation: true },
  })
  if (!row || row.grantId && (row.grantId !== row.installation.grantId ||
    row.delegatedActorId !== row.installation.responsibleActorId)) return
  const cursor = row.cursor as unknown as WorkflowCursor
  const graph = WorkflowGraphV2Schema.parse(cursor.plan?.graph ?? row.revision.graph)
  // One quiet episode needs at most one check even if multiple monitors watch the same writer.
  const monitor = graph.monitors.filter(m => m.watches.some(id =>
    graph.nodes.some(n => n.id === id && n.type === 't3_session' && n.access === 'writer')
    && ['running', 'waiting'].includes(cursor.results[id]?.state ?? '')))
    .sort((a, b) => a.intervalSeconds - b.intervalSeconds)[0]
  if (!monitor) return
  return { monitor, workflow: { id: row.id, version: row.version }, actorId: row.delegatedActorId }
}

/** No prompt or model call. Waits, questions and delegated work interrupt the
 * quiet interval. A partial page never establishes inactivity. */
export async function readProgress(db: PrismaClient, client: DevT3Client, writer: TicketWriter,
  link: DevThreadLink, page: Page, humanAuthorityAdmission?: HumanAuthorityAdmission): Promise<Notice | null> {
  const turn = writer.lastRunId
  const { threadId } = link
  if (!threadId || !turn || page.hasMore || !activeWriter(page, turn)) return null
  const watch = await watchFor(db, writer, link)
  if (!watch) return null
  const monitorId = watch.monitor?.id ?? ':ticket'
  const [previous] = await db.$queryRaw<Position[]>`
    SELECT after_position::float8 AS "afterPosition", checked_at AS "checkedAt", concern
    FROM workflow_progress_cursors WHERE writer_id = ${writer.id}::uuid
      AND monitor_id = ${monitorId} AND turn = ${turn}`
  const result = await inspectProgress({
    monitor: watch.monitor, previous, latest: page.nextPosition ?? link.pollPosition ?? 0,
    updatedAt: page.thread.updatedAt, now: Date.now(),
    read: async (query, chars) => {
      const { taskId, projectId, agentId, organizationId, teamId } = link
      const work = await db.agentTicketWork.findFirst({ where: { id: writer.workId, taskId, agentId,
        status: 'active', endedAt: null, startedByUserId: watch.actorId },
        select: { ownerOrigin: true, threadId: true, thread: { select: { channelId: true } } } })
      if (!work || !link.runId) throw new Error('Ticket assignment changed')
      const actor = withActionContext(buildAgentActorContext({
        agentId, channelId: work.thread.channelId, organizationId, projectId, teamId, taskId, threadId: work.threadId,
        source: TICKET_WORK_PURPOSE, authorizerOrigin: HumanAuthorizationOriginSchema.safeParse(work.ownerOrigin).data,
      }), { ticketWorkId: writer.workId })
      await createWorkerHumanAuthority({ prisma: db, humanAuthorityAdmission }, actor)()
      const rawTail = await ticketTimeline(db, link, await client.read(threadId, query, chars))
      const tail = rawTail.thread.pendingRequestCount > 0
        ? await clearProvenStalePendingPage(db, client, writer, rawTail, { allowActiveRun: true })
        : rawTail
      if (!activeWriter(tail, turn) || tail.hasMore || tail.thread.projectId !== link.remoteProjectId
        || tail.thread.updatedAt !== page.thread.updatedAt) throw new Error('Session changed during inactivity check')
      return { nextPosition: tail.nextPosition, items: tail.items.filter(item => item.runId === turn) }
    },
  })
  return result ? { ...result, previous, writerId: writer.id, turn, monitorId, workflow: watch.workflow } : null
}

/** The link update, quiet clock and wake commit together. A losing poller
 * cannot replace a newer observation or deliver a stale warning. */
export async function persistProgress(tx: Prisma.TransactionClient, writer: TicketWriter,
  page: Page, n: Notice | null, possiblePull: boolean) {
  if (!writer.lastRunId) return
  if (!activeWriter(page, writer.lastRunId) || page.hasMore) {
    await tx.$executeRaw`DELETE FROM workflow_progress_cursors
      WHERE writer_id = ${writer.id}::uuid AND turn = ${writer.lastRunId}`
    return
  }
  if (possiblePull) await tx.$executeRaw`UPDATE workflow_progress_cursors SET activity_at = NULL
    WHERE writer_id = ${writer.id}::uuid AND turn = ${writer.lastRunId} AND activity_at IS NOT NULL`
  if (!n) return
  const activity = page.items.filter(item => item.runId === n.turn && item.visibility === 'local'
    && item.sourceThreadId === page.thread.threadId && item.status === 'completed'
    && ['assistant_message', 'dynamic_tool', 'command_execution'].includes(item.type))
    .reduce((latest, item) => Math.max(latest, Date.parse(item.updatedAt)), 0)
  const activityAt = !possiblePull
    && activity && activity <= Date.now() ? new Date(activity) : null
  const changed = await tx.$executeRaw`
    INSERT INTO workflow_progress_cursors (writer_id, monitor_id, turn, after_position, concern, activity_at)
    SELECT ${n.writerId}::uuid, ${n.monitorId}, ${n.turn}, ${n.afterPosition}, ${n.concern}, ${activityAt}::timestamp
    WHERE (${!n.concern} OR EXISTS (
      SELECT 1 FROM workflow_progress_cursors WHERE writer_id = ${n.writerId}::uuid
        AND monitor_id = ${n.monitorId} AND turn = ${n.turn}
        AND checked_at = ${n.previous?.checkedAt ?? null}::timestamp AND concern IS DISTINCT FROM 'stall'))
      AND (${!n.workflow} OR EXISTS (
      SELECT 1 FROM workflow_runs_v2 r JOIN workflow_installations_v2 i ON i.id = r.installation_id
      WHERE r.id = ${n.workflow?.id ?? null}::uuid AND r.version = ${n.workflow?.version ?? null}
        AND i.revoked_at IS NULL AND (r.grant_id IS NULL OR r.grant_id = i.grant_id)))
    ON CONFLICT (writer_id, monitor_id, turn) DO UPDATE SET
      activity_at = GREATEST(workflow_progress_cursors.activity_at, excluded.activity_at),
      after_position = excluded.after_position, concern = excluded.concern, checked_at = CURRENT_TIMESTAMP
    WHERE workflow_progress_cursors.checked_at = ${n.previous?.checkedAt ?? null}::timestamp
      AND workflow_progress_cursors.after_position <= excluded.after_position`
  if (changed && n.concern && n.previous) return 'quiet:' + n.turn + ':' + n.previous.checkedAt.toISOString()
}
