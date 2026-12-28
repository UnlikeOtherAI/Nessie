import type { Prisma, DevTicketWriter } from '@prisma/client'

type UnitWriter = Pick<DevTicketWriter, 'id' | 'workId' | 'generation' | 'taskId' | 'teamId' | 'organizationId'>
  & { workUnitId?: string | null }

/** The ticket grant and the workflow grant are independent. A reservation
 * remains exclusive while either is suspended. This is not a release path. */
export async function currentUnitAuthority(tx: Prisma.TransactionClient, writer: UnitWriter) {
  if (!writer.workUnitId) return true
  const [row] = await tx.$queryRaw<{ id: string }[]>`
    SELECT u.id FROM workflow_work_units u
    JOIN workflow_runs_v2 r ON r.id = u.workflow_run_id
    JOIN workflow_installations_v2 i ON i.id = r.installation_id AND i.revision_id = r.revision_id
    JOIN workflow_revisions v ON v.id = r.revision_id
    JOIN workflow_definitions d ON d.id = v.definition_id
    JOIN agent_ticket_work a ON a.task_id = r.task_id AND a.started_by_user_id = r.delegated_actor_id
    JOIN dev_ticket_writers w ON w.work_unit_id = u.id AND w.work_id = a.id
    WHERE u.id = ${writer.workUnitId}::uuid AND w.id = ${writer.id}::uuid AND a.id = ${writer.workId}::uuid
      AND r.task_id = ${writer.taskId}::uuid AND d.team_id = ${writer.teamId}::uuid
      AND d.organization_id = ${writer.organizationId}::uuid AND u.generation = ${writer.generation}
      AND r.status IN ('running', 'waiting') AND i.revoked_at IS NULL AND w.released_at IS NULL
      AND (r.event = 'manual' OR (i.grant_id = r.grant_id AND i.responsible_actor_id = r.delegated_actor_id))`
  return !!row
}
