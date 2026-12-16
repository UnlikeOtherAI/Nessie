import { Prisma } from '@prisma/client'
import { conversationDeliveryWhere } from '@nessie/db'

/** The persisted route, independent of current authority. A deleted agent or
 * question still needs fenced cleanup. Non-chat coordinators retain their own
 * setup failure, retry and delivery policies. */
const routes = Prisma.sql`
  SELECT d.id, d.root_run_id, d.coordinator_agent_id, d.return_thread_id, d.requesting_user_id,
         d.continuation_run_id, d.created_at, d.updated_at
  FROM agent_delegations d
  JOIN runs root ON root.id = d.root_run_id AND root.agent_id = d.coordinator_agent_id
    AND root.thread_id = d.return_thread_id
  JOIN agents a ON a.id = root.agent_id
  LEFT JOIN users owner ON owner.id = a.owner_user_id
  JOIN threads room ON room.id = root.thread_id
  JOIN channels c ON c.id = room.channel_id
  JOIN agent_trigger_deliveries delivery ON delivery.id = root.trigger_delivery_id
  WHERE d.depth = 1 AND d.requesting_user_id IS NOT NULL AND d.outcome_job_id IS NULL
    AND root.principal_user_id IS NULL AND root.outcome_job_id IS NULL AND root.delegation_invocation_id IS NULL
    AND a.agent_kind = 'shared' AND NOT (a.visibility = 'private' AND owner.uoa_sub IS NOT NULL)
    AND c.dashboard_id IS NULL AND (c.system_channel_type IS NULL
      OR c.system_channel_type NOT IN ('agent_email', 'client_channel'))
    AND NOT EXISTS (SELECT 1 FROM email_conversations mail WHERE mail.thread_id = room.id)
    AND delivery.source = ${conversationDeliveryWhere.source}
    AND delivery.payload->>'kind' = ${conversationDeliveryWhere.payload.equals}`

export const eligibleReturnAssignment = async (db: Prisma.TransactionClient, assignmentId: string) => {
  const rows = await db.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT route.id FROM (${routes}) route WHERE route.id = ${assignmentId}::uuid`)
  return rows.length === 1
}

/** One assignment anchors all descendants, including an extended worker
 * whose parent changed. Join before applying any recovery page limit. */
export const returnRouteJoin = Prisma.sql`
  JOIN LATERAL (
    SELECT id, updated_at FROM (${routes}) eligible
    WHERE eligible.root_run_id = r.delegation_root_run_id AND eligible.continuation_run_id IS NOT NULL
      AND eligible.coordinator_agent_id = r.agent_id AND eligible.return_thread_id = r.thread_id
      AND r.continuation_of_run_id IS NOT NULL AND r.id <> r.delegation_root_run_id
      AND r.delegation_invocation_id IS NULL AND r.principal_user_id IS NULL AND r.outcome_job_id IS NULL
    ORDER BY eligible.created_at, eligible.id LIMIT 1
  ) route ON true`

export const returnAssignmentId = async (db: Prisma.TransactionClient, runId: string) => {
  const rows = await db.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT route.id FROM runs r ${returnRouteJoin} WHERE r.id = ${runId}::uuid`)
  return rows[0]?.id
}
