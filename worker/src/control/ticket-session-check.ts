import { ticketWriterFence } from '@nessie/executor-manage'
import type { Prisma } from '@prisma/client'

type Scope = { organizationId: string; projectId: string; taskId: string; agentId: string; workId: string }
type Facts = { review: boolean; state: string; released: boolean; merged: boolean | null; settled: boolean;
  importPending: boolean | null }

/** A hint for an existing reminder, never authority to move a ticket or settle a session. */
export function sessionCheckNote(facts: Facts): string {
  if (facts.merged && !facts.settled) return 'The merged PR has no matching T3 settlement receipt.'
  if (facts.merged && facts.importPending) return 'The original settled. Verify the missing T3 import receipt.'
  if (!facts.released && facts.state === 'waiting') return 'The linked T3 session was waiting for input.'
  if (!facts.released && facts.review && facts.state === 'working') return 'T3 reports active work on a ticket in Review.'
  return ''
}

/** Compare only the latest writer of this assignment. Do not expose turns or infer an import from a branch. */
export async function checkTicketSession(db: Prisma.TransactionClient, scope: Scope): Promise<string> {
  const fence = await ticketWriterFence(db, scope.workId)
  if (!fence || fence.agentId !== scope.agentId || fence.projectId !== scope.projectId
    || fence.taskId !== scope.taskId || fence.organizationId !== scope.organizationId) return ''
  const [facts] = await db.$queryRaw<Facts[]>`
    SELECT t.status = 'review' AS review, l.state, d.released_at IS NOT NULL AS released,
      w.last_pr_state = 'MERGED' AND d.feedback_state->>'status' = 'confirmed'
        AND d.feedback_state#>>'{snapshot,state}' = 'merged'
        AND d.feedback_state#>>'{snapshot,mergeCommit}' = d.feedback_state->>'mergeWake' AS merged,
      d.feedback_state->>'settledMerge' IS NOT DISTINCT FROM d.feedback_state->>'mergeWake' AS settled,
      (d.intent->>'importToken' IS NOT NULL OR d.intent->'importAttempt'->>'token' IS NOT NULL
        OR d.intent->>'unsettledImportAt' > to_char(now() AT TIME ZONE 'UTC' - interval '1 hour',
          'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
        AND (d.intent#>>'{importSettlement,sha}' IS DISTINCT FROM d.feedback_state->>'mergeWake'
          OR d.intent#>>'{importSettlement,token}' IS DISTINCT FROM
            COALESCE(d.intent#>>'{importAttempt,token}', d.intent->>'importToken')) AS "importPending"
    FROM agent_ticket_work w JOIN tasks t ON t.id = w.task_id AND t.organization_id = w.organization_id
      AND t.project_id = w.project_id AND (t.assignee_agent_id IS NULL OR t.assignee_agent_id = w.agent_id)
    JOIN LATERAL (SELECT * FROM dev_ticket_writers v WHERE v.work_id = w.id AND v.task_id = t.id
      AND v.organization_id = w.organization_id AND v.team_id = ${fence.teamId}::uuid AND v.project_id = w.project_id
      AND v.agent_id = w.agent_id AND v.assignment_revision = t.assignment_revision
      AND v.generation = t.start_generation AND v.work_unit_id IS NULL ORDER BY v.created_at DESC, v.id LIMIT 1) d
      ON d.source = 't3'
    JOIN dev_thread_links l ON l.id = d.id AND l.thread_id = d.session_id AND l.agent_id = d.agent_id
      AND l.organization_id = d.organization_id AND l.team_id = d.team_id AND l.project_id = d.project_id
      AND l.task_id = d.task_id AND l.environment_id::text = d.intent->>'environmentId'
      AND l.remote_project_id = d.intent->>'t3ProjectId'
    WHERE w.id = ${scope.workId}::uuid AND w.task_id = ${scope.taskId}::uuid AND w.agent_id = ${scope.agentId}::uuid
      AND w.organization_id = ${scope.organizationId}::uuid AND w.project_id = ${scope.projectId}::uuid
      AND w.status = 'active' AND w.ended_at IS NULL AND t.archived_at IS NULL AND t.assignee_user_id IS NULL
      AND (t.team_id IS NULL OR t.team_id = d.team_id)
      AND t.status IN ('in_progress','review') AND w.delivery_receipt->>'hold' IS NULL
      AND w.delivery_receipt->>'deliveryPolicy' IS NULL`
  const note = facts && sessionCheckNote(facts)
  return note ? ' ' + note + ' Recheck current status and authority before acting. Respect pending work and gates.' : ''
}

export const settlementBeforeDone = 'If T3 was used, verify original and verified import receipts before Done. '
  + 'Keep missing receipts in Review and recheck within an hour. If policy or no PR prevents early settlement, '
  + 'ask the owner once to settle finished work in T3. For a confirmed missing original record its absence and '
  + 'verified completion evidence instead. Offline or missing history is not proof. Never retire to bypass a hold.'
