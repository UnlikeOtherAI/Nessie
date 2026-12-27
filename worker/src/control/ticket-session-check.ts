import { ticketWriterFence } from '@nessie/executor-manage'
import { sharedSessionBlocked } from './ticket-session-bindings.js'
import type { Prisma } from '@prisma/client'

type Scope = { organizationId: string; projectId: string; taskId: string; agentId: string; workId: string }
type Facts = { review: boolean; state: string; released: boolean; merged: boolean | null; settled: boolean;
  importPending: boolean | null; pendingSend?: boolean; watched?: boolean; overdue?: boolean; stale?: boolean
  protectedRequest?: boolean }

/** A hint for an existing reminder, never authority to move a ticket or settle a session. */
export function sessionCheckNote(facts: Facts): string {
  if (!facts.released && facts.pendingSend) return 'A T3 send has no acceptance receipt. Reconcile the original request. '
    + 'Do not resend new instructions, retire the session or start another writer.'
  if (!facts.released && facts.watched) return 'A possible T3 move is unresolved. Verify the destination and access.'
  if (facts.merged && !facts.settled) return 'The merged PR has no matching T3 settlement receipt.'
  if (facts.merged && facts.importPending) return 'The original settled. Verify the missing T3 import receipt. '
    + 'Read imports:true on the original session. For a proven idle copy with no other work use its current '
    + 'importRef with dev_thread_recover and settleOnly:true. Confirm the receipt on readback.'
  if (!facts.released && facts.protectedRequest) return 'T3 needs a decision. Check dev_thread_coordinate status '
    + 'and privateCardDelivered. Keep protected requests with the owner.'
  if (!facts.released && ['closed', 'failed'].includes(facts.state)) {
    return 'The T3 session stopped but its writer is still reserved. Verify the last result and any move.'
  }
  if (!facts.released && facts.state === 'waiting') return 'The linked T3 session was waiting for input.'
  if (!facts.released && facts.stale) return 'No fresh T3 status for an hour. Check connectivity and the original session.'
  if (!facts.released && facts.overdue) return 'T3 reported no progress for an hour. Check the session and its '
    + 'background work. Leave productive builds, tests and reviewers running.'
  if (!facts.released && facts.review && facts.state === 'working') return 'T3 reports active work on a ticket in Review.'
  return ''
}

/** Compare all writers of this assignment, including earlier merged sessions. Do not expose turns or infer an import from a branch. */
export async function checkTicketSession(db: Prisma.TransactionClient, scope: Scope): Promise<string> {
  const fence = await ticketWriterFence(db, scope.workId)
  if (!fence || fence.agentId !== scope.agentId || fence.projectId !== scope.projectId
    || fence.taskId !== scope.taskId || fence.organizationId !== scope.organizationId) return ''
  const facts = await db.$queryRaw<Facts[]>`
    SELECT t.status = 'review' AS review, l.state, d.released_at IS NOT NULL AS released,
      d.pending_turn IS NOT NULL AS "pendingSend", d.intent ? 'importWatch' AS watched,
      GREATEST(l.started_at, d.created_at, l.updated_at) <= now() - interval '1 hour' AS overdue,
      COALESCE(l.last_checked_at, d.created_at) <= now() - interval '1 hour' AS stale,
      EXISTS (SELECT 1 FROM dev_ticket_coordination c
        WHERE c.writer_id = d.id AND c.work_id = w.id AND c.team_id = d.team_id AND c.run_id = d.last_run_id
          AND c.kind = 'question' AND c.status = 'human') AS "protectedRequest",
      d.feedback_state->>'status' = 'confirmed'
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
    JOIN agent_triggers a ON a.id = w.trigger_id AND a.agent_id = w.agent_id
      AND a.enabled AND a.status = 'active' AND a.type = 'ticket_changed'
    JOIN dev_ticket_writers d ON d.work_id = w.id AND d.task_id = t.id AND d.source = 't3'
      AND d.organization_id = w.organization_id AND d.team_id = ${fence.teamId}::uuid AND d.project_id = w.project_id
      AND d.agent_id = w.agent_id AND d.assignment_revision = t.assignment_revision
      AND d.generation = t.start_generation AND d.work_unit_id IS NULL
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
  const notes = [...new Set(facts.map(sessionCheckNote).filter(Boolean))]
  if (await sharedSessionBlocked(db, scope.workId, fence.teamId)) {
    notes.push('A shared session may be blocked. Check its owner ticket. Only that ticket can direct the writer.')
  }
  if (!notes.length) return ''
  return ' ' + notes.join(' ') + ' Use dev_thread_read with references:true to identify all affected sessions. '
    + 'Verify current grants. '
    + 'Resolve blockers in your brief now. Respect holds and project instructions. Escalate once if needed.'
}

export const settlementBeforeDone = 'If T3 was used, verify original and verified import receipts before Done. '
  + 'Keep missing receipts in Review and recheck within an hour. If policy or no PR prevents early settlement, '
  + 'ask the owner once to settle finished work in T3. For a confirmed missing original record its absence and '
  + 'verified completion evidence instead. Offline or missing history is not proof. Never retire to bypass a hold.'
