import { Prisma } from '@prisma/client'
import { T3_TICKET_WATCH_LIMIT, T3TicketWatchSchema, type T3TicketWatch } from '@nessie/schemas'
import { verifiedDevEnvironmentMachine } from './dev-environment-machine.js'

type Binding = {
  id: string; organizationId: string; teamId: string; instanceId: string; environmentId: string; threadId: string
}

/** Under the signed connection lock. A report can only bring an existing status check forward.
 * No request, decision, permission or session state is accepted from the notification. */
export async function exchangeTicketWatch(tx: Prisma.TransactionClient, machineId: string,
  report: T3TicketWatch | undefined, now: Date): Promise<T3TicketWatch | undefined> {
  const bindings = await tx.$queryRaw<Binding[]>`
    SELECT l.id, e.organization_id AS "organizationId", e.team_id AS "teamId", e.instance_id AS "instanceId",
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
      AND l.fenced_at IS NULL AND l.state NOT IN ('closed', 'failed')
    ORDER BY l.started_at DESC, l.id LIMIT ${T3_TICKET_WATCH_LIMIT}`
  const verified = new Map<string, boolean>()
  const allowed: Binding[] = []
  for (const row of bindings) {
    if (!verified.has(row.instanceId)) verified.set(row.instanceId,
      !!await verifiedDevEnvironmentMachine(tx, row, row.instanceId, machineId, now))
    if (verified.get(row.instanceId)) allowed.push(row)
  }
  if (!allowed.length || allowed.some(row => row.environmentId !== allowed[0]!.environmentId)) return
  const watch = T3TicketWatchSchema.safeParse({ environmentId: allowed[0]!.environmentId,
    threadIds: [...new Set(allowed.map(row => row.threadId))] })
  if (!watch.success) return
  if (report && report.environmentId === watch.data.environmentId) {
    const hits = allowed.filter(row => report.threadIds.includes(row.threadId))
    if (hits.length) {
      const ids = Prisma.join(hits.map(row => Prisma.sql`${row.id}::uuid`))
      const due = await tx.$executeRaw`UPDATE dev_thread_links SET request_check_at = NULL WHERE id IN (
        SELECT id FROM dev_thread_links WHERE id IN (${ids}) FOR UPDATE SKIP LOCKED)`
      if (due) await tx.$executeRaw`NOTIFY nessie_t3_ticket_request`
    }
  }
  return watch.data
}
