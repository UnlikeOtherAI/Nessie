import { Prisma } from '@prisma/client'
import { T3_TICKET_WATCH_LIMIT, T3TicketWatchSchema, type T3TicketWatch } from '@nessie/schemas'
import { verifiedDevEnvironmentMachine } from './dev-environment-machine.js'
import { allowsExternalTicketLaunch } from './dev-ticket-isolation.js'
import { ticketWriterFence } from './dev-ticket-writer.js'
import { currentUnitAuthority } from './ticket-unit-authority.js'

export type TicketGrantReader = (tx: Prisma.TransactionClient,
  row: { organizationId: string; agentId: string; workId: string }, instanceId: string) =>
  Promise<{ current: string; revision: string } | null>
type Binding = {
  workId: string; agentId: string; grant: string; projectId: string; environment: string; repository: unknown
  workUnitId: string | null; generation: number; taskId: string
  id: string; organizationId: string; teamId: string; instanceId: string; environmentId: string; threadId: string
}

/** Under the signed connection lock. A report can only bring an existing status check forward.
 * No request, decision, permission or session state is accepted from the notification. */
export async function exchangeTicketWatch(tx: Prisma.TransactionClient, machineId: string,
  report: T3TicketWatch | undefined, now: Date, grants: TicketGrantReader): Promise<T3TicketWatch | undefined> {
  // A poll may already hold one of the signalled rows. Acquire these locks in
  // stable order before reading any authority that could change while waiting.
  if (report) {
    await tx.$queryRaw`SELECT l.id FROM dev_thread_links l JOIN dev_environments e ON e.id = l.environment_id
      WHERE e.machine_id = ${machineId}::uuid AND e.remote_environment_id = ${report.environmentId}
        AND l.thread_id IN (${Prisma.join(report.threadIds)}) AND l.fenced_at IS NULL
      ORDER BY l.id FOR UPDATE OF l`
  }
  const bindings = await tx.$queryRaw<Binding[]>`
    SELECT l.id, d.work_id AS "workId", d.agent_id AS "agentId", d.intent->>'grant' AS "grant",
      d.work_unit_id AS "workUnitId", d.generation, d.task_id AS "taskId",
      d.project_id AS "projectId", e.id AS environment, d.intent->'repository' AS repository,
      e.organization_id AS "organizationId", e.team_id AS "teamId", e.instance_id AS "instanceId",
      e.remote_environment_id AS "environmentId", l.thread_id AS "threadId"
    FROM dev_environments e JOIN dev_thread_links l ON l.environment_id = e.id
      AND l.organization_id = e.organization_id AND l.team_id = e.team_id
    JOIN dev_ticket_writers d ON d.id = l.id AND d.session_id = l.thread_id AND d.source = 't3'
      AND d.machine_id = e.machine_id AND d.agent_id = l.agent_id AND d.task_id = l.task_id
      AND d.project_id = l.project_id AND d.organization_id = e.organization_id AND d.team_id = e.team_id
      AND d.intent->>'environmentId' = e.id::text AND d.intent->>'instanceId' = e.instance_id::text
      AND d.intent->>'t3ProjectId' = l.remote_project_id
    JOIN agent_ticket_work w ON w.id = d.work_id AND w.task_id = d.task_id AND w.agent_id = d.agent_id
      AND w.project_id = d.project_id AND w.organization_id = d.organization_id
    JOIN runs r ON r.id = l.run_id AND r.ticket_work_id = w.id AND r.thread_id = w.thread_id
      AND r.trigger_id = w.trigger_id AND r.agent_id = w.agent_id
    JOIN agent_triggers a ON a.id = w.trigger_id AND a.agent_id = w.agent_id AND a.type = 'ticket_changed'
      AND a.enabled AND a.status = 'active'
    JOIN tasks t ON t.id = d.task_id AND t.project_id = d.project_id AND t.organization_id = d.organization_id
      AND t.assignment_revision = d.assignment_revision AND t.start_generation = d.generation
      AND (t.team_id IS NULL OR t.team_id = d.team_id) AND t.archived_at IS NULL AND t.assignee_user_id IS NULL
      AND (t.assignee_agent_id IS NULL OR t.assignee_agent_id = d.agent_id)
    WHERE e.machine_id = ${machineId}::uuid AND e.remote_environment_id IS NOT NULL
      AND w.status = 'active' AND w.ended_at IS NULL AND w.delivery_receipt->>'hold' IS NULL
      AND d.released_at IS NULL AND d.withdrawn_at IS NULL AND d.pending_turn IS NULL
      AND (w.start_generation IS NULL OR w.start_generation = d.generation)
      AND l.fenced_at IS NULL AND l.state NOT IN ('closed', 'failed')
    ORDER BY l.started_at DESC, l.id LIMIT ${T3_TICKET_WATCH_LIMIT}`
  const verified = new Map<string, boolean>()
  const allowed: Binding[] = []
  for (const row of bindings) {
    if (!verified.has(row.instanceId)) verified.set(row.instanceId,
      !!await verifiedDevEnvironmentMachine(tx, row, row.instanceId, machineId, now))
    if (!verified.get(row.instanceId)) continue
    const fence = await ticketWriterFence(tx, row.workId)
    if (!fence || fence.teamId !== row.teamId || fence.generation !== row.generation
      || fence.projectId !== row.projectId || fence.agentId !== row.agentId) continue
    const grant = await grants(tx, row, row.instanceId)
    if (!grant || (grant.current !== row.grant && grant.revision !== row.grant)) continue
    if (await currentUnitAuthority(tx, row)
      && await allowsExternalTicketLaunch(tx, row.projectId, row.environment, machineId, row.repository)) {
      allowed.push(row)
    }
  }
  if (!allowed.length || allowed.some(row => row.environmentId !== allowed[0]!.environmentId)) return
  const watch = T3TicketWatchSchema.safeParse({ environmentId: allowed[0]!.environmentId,
    threadIds: [...new Set(allowed.map(row => row.threadId))] })
  if (!watch.success) return
  if (report && report.environmentId === watch.data.environmentId) {
    const hits = allowed.filter(row => report.threadIds.includes(row.threadId))
    if (hits.length) {
      const ids = Prisma.join(hits.map(row => Prisma.sql`${row.id}::uuid`))
      // Wait for a concurrent claim. Only a committed due marker can acknowledge the hint.
      await tx.$executeRaw`WITH due AS (
        UPDATE dev_thread_links SET request_check_at = NULL, request_hint_at = clock_timestamp()
        WHERE id IN (${ids}) AND fenced_at IS NULL
        RETURNING id
      ) SELECT pg_notify('nessie_t3_ticket_request', id::text) FROM due`
    }
  }
  return watch.data
}
