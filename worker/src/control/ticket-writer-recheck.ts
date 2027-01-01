import { CLOSED_DEPENDENCY_STATUSES, GoalMetadataSchema } from '@nessie/schemas'
import { Prisma, type PrismaClient } from '@prisma/client'
import { TICKET_WORK_HOURLY_CHECK_NOTE } from '@nessie/team-admin'
import { goalAllowsTicketWake } from './ticket-work-eligibility.js'

/**
 * Changing pickup permissions can interrupt a session without ending its assignment.
 * Advance only the automatic check that predates the withdrawal. A later reminder cannot
 * match the same change, even after a restart. No session, grant or reply is reused.
 */
export async function advanceInterruptedWriterChecks(db: PrismaClient, now: Date) {
  return db.$transaction(async tx => {
    const rows = await tx.$queryRaw<{ id: string; workId: string; goal: Prisma.JsonValue }[]>`
      SELECT m.id, w.id AS "workId", w.goal_metadata AS goal
      FROM agent_reminders m
      JOIN agent_ticket_work w ON w.id = m.work_id AND w.thread_id = m.thread_id AND w.agent_id = m.agent_id
      JOIN agent_triggers g ON g.id = w.trigger_id AND g.agent_id = w.agent_id
      JOIN tasks t ON t.id = w.task_id AND t.organization_id = w.organization_id AND t.project_id = w.project_id
      JOIN dev_ticket_writers d ON d.work_id = w.id AND d.task_id = w.task_id AND d.agent_id = w.agent_id
        AND d.organization_id = w.organization_id AND d.project_id = w.project_id
        AND d.assignment_revision = t.assignment_revision AND d.generation = t.start_generation
      JOIN dev_thread_links l ON l.id = d.id AND l.thread_id = d.session_id AND l.task_id = d.task_id
        AND l.agent_id = d.agent_id AND l.team_id = d.team_id AND l.project_id = d.project_id
        AND l.organization_id = d.organization_id AND l.state = 'closed' AND l.fenced_at IS NOT NULL
      JOIN runs r ON r.id = l.run_id AND r.ticket_work_id = w.id AND r.agent_id = w.agent_id
        AND r.trigger_id = g.id AND r.thread_id = w.thread_id AND r.status = 'completed'
        AND r.cancel_requested_at IS NULL
      JOIN agent_trigger_deliveries q ON q.id = r.trigger_delivery_id AND q.trigger_id = g.id
        AND q.status = 'delivered' AND q.payload->>'taskId' = t.id::text
        AND (q.payload->>'workId' IS NULL OR q.payload->>'workId' = w.id::text)
      WHERE m.status = 'pending' AND m.automatic_check AND m.due_at > ${now}
        AND m.note = ${TICKET_WORK_HOURLY_CHECK_NOTE}
        AND w.status = 'active' AND w.ended_at IS NULL AND w.awaiting_answer_at IS NULL
        AND NOT (coalesce(w.delivery_receipt, '{}'::jsonb)
          ?| ARRAY['hold','deliveryPolicy','approval','consent','merge'])
        AND t.status = 'in_progress' AND t.archived_at IS NULL AND t.assignee_agent_id = w.agent_id
        AND t.assignee_user_id IS NULL AND g.type = 'ticket_changed' AND g.enabled
        AND g.status = 'active' AND g.retired_at IS NULL
        AND d.intent->>'pickupChange' = d.id::text AND m.created_at <= d.withdrawn_at
        AND q.launch_revision <> '' AND q.launch_revision <> d.intent->>'pickupRevision'
        AND (SELECT x.status <> 'cancelled' AND x.cancel_requested_at IS NULL
          FROM runs x WHERE x.ticket_work_id = w.id ORDER BY x.created_at DESC, x.id DESC LIMIT 1)
        AND l.role = 'implementer' AND d.source = 't3' AND d.work_unit_id IS NULL AND d.last_run_id IS NOT NULL
        AND d.released_at <= ${now} AND d.released_at >= d.withdrawn_at
        AND d.shutdown->>'archived' = 'true' AND d.shutdown->>'missing' IS NULL
        AND d.shutdown->>'threadId' = d.session_id AND NOT (d.intent ?| ARRAY['importWatch','settledMoveAt'])
        AND NOT EXISTS (SELECT 1 FROM task_dependencies dep JOIN tasks b ON b.id = dep.depends_on_task_id
          WHERE dep.task_id = t.id AND b.archived_at IS NULL
            AND b.status::text NOT IN (${Prisma.join([...CLOSED_DEPENDENCY_STATUSES])}))
        AND NOT EXISTS (SELECT 1 FROM dev_ticket_writers n WHERE n.work_id = w.id AND n.id <> d.id
          AND (n.released_at IS NULL OR n.created_at >= d.created_at))
        AND NOT EXISTS (SELECT 1 FROM runs x WHERE x.ticket_work_id = w.id
          AND (x.created_at >= d.withdrawn_at OR x.status IN ('pending','running','waiting_input','waiting_approval')))
      ORDER BY m.due_at, m.id FOR UPDATE OF w,m SKIP LOCKED`
    const ids = rows.filter(row => (!row.goal || GoalMetadataSchema.safeParse(row.goal).success)
      && goalAllowsTicketWake(row.workId, 'active', row.goal)).map(row => row.id)
    if (!ids.length) return 0
    const result = await tx.agentReminder.updateMany({
      where: { id: { in: ids }, status: 'pending', automaticCheck: true, dueAt: { gt: now } },
      data: { dueAt: now, note: 'The pickup rule changed and the previous coding session was archived. '
        + 'Check current permissions, the branch, PR and remaining work before deciding whether to continue. '
        + 'Verify prior effects and avoid duplicate work.' },
    })
    return result.count
  })
}
