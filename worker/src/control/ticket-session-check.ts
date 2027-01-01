import { ticketWriterFence } from '@nessie/executor-manage'
import { archiveRetirementOwnerCheckSql, archivedUnsettledLinkSql } from '@nessie/team-admin'
import { readableSession, sharedSessionBlocked } from './ticket-session-bindings.js'
import { TICKET_WORK_CHECK_BACK_MAX_MINUTES } from '@nessie/schemas'
import type { Prisma, PrismaClient } from '@prisma/client'
import { lockRetainedTicketTrigger, lockTicketWake } from './ticket-wake-lock.js'

type Scope = { organizationId: string; projectId: string; taskId: string; agentId: string; workId: string }
type Facts = { review: boolean; state: string; released: boolean; merged: boolean | null; settled: boolean;
  importPending: boolean | null; pendingSend?: boolean; watched?: boolean; overdue?: boolean; stale?: boolean
  transferPending?: boolean; movedMerge?: boolean; archivedUnsettled?: boolean; retirementOwnerCheck?: boolean
  personal?: boolean; protectedRequest?: boolean; progressing?: boolean }

/** A hint for an existing reminder, never authority to move a ticket or settle a session. */
export function sessionCheckNote(facts: Facts): string {
  if (facts.retirementOwnerCheck) return 'An earlier T3 session awaits owner confirmation. '
    + 'Do not retry retirement until the owner updates it in T3 Code. Do not repeat an existing request. '
    + 'Only after the owner confirms it is settled and archived, use dev_thread_organize with action:settle '
    + 'and retire:true on that earlier session to record the receipt. Verify it before Done.'
  if (facts.archivedUnsettled) return 'A superseded T3 session was archived without settlement. '
    + 'Check the earlier session status, its replacement and pending work. Only when verified idle with no open PR, '
    + 'use dev_thread_organize with action:settle and retire:true on the superseded session. Verify the receipt.'
  if (!facts.released && facts.movedMerge && facts.merged && !facts.settled) {
    return 'A moved session lacks a receipt. Recheck the merged head, outstanding work and any prior decision. '
      + 'Use dev_thread_publish with merged:true, sessionId, pullRequestUrl and head, even for a linked PR. '
      + 'Confirm settlementRef only for the same idle turn with no other work. Keep private turns withheld.'
  }
  if (!facts.released && facts.pendingSend) return 'A T3 send has no acceptance receipt. Reconcile the original request. '
    + 'If T3 moved it, read imports:true on the original. For a settled destination with a verified merge, '
    + 'use dev_thread_publish with merged:true. Check originalIdle, destinationIdle and openBranchPullRequests. '
    + 'Confirm settlementRef only if both ends are idle, the branch has no open PR and no other session work remains. '
    + 'Delivery stays unknown. Do not resend, use retire:true or start another writer.'
  if (facts.personal) return ''
  if (!facts.released && facts.watched) return 'A possible T3 move is unresolved. Verify the destination and access.'
  if (facts.merged && !facts.settled) return 'The merged PR has no matching T3 settlement receipt.'
  if (facts.merged && facts.settled && facts.released && facts.transferPending) {
    return 'A transfer source lacks a receipt. Before Done, read transfers:true on the owning session. '
      + 'For each verified idle source with no other work, use dev_thread_organize with its transferRef, '
      + 'action:settle and retire:true. Confirm every receipt on readback. Keep blocked work in Review.'
  }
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
  if (!facts.released && facts.review && facts.state === 'working' && !facts.progressing) {
    return 'T3 reports active work on a ticket in Review.'
  }
  return ''
}

/** Check earlier writers too. Neither a branch name nor a status grants access to a turn. */
async function comparison(db: Prisma.TransactionClient, scope: Scope) {
  const fence = await ticketWriterFence(db, scope.workId)
  if (!fence || fence.agentId !== scope.agentId || fence.projectId !== scope.projectId
    || fence.taskId !== scope.taskId || fence.organizationId !== scope.organizationId) return { note: '', healthy: false }
  const facts = await db.$queryRaw<(Facts & { id: string })[]>`
    SELECT d.id, t.status = 'review' AS review, l.state, d.released_at IS NOT NULL AS released,
      t.assignee_user_id IS NOT NULL AS personal,
      d.last_run_id IN (d.intent->>'unconfirmedMoveRun', d.intent->>'resumedRun')
        AND d.pending_turn IS NULL
        AND w.awaiting_answer_at IS NULL AS "movedMerge",
      d.released_at IS NOT NULL AND (${archiveRetirementOwnerCheckSql}) AS "retirementOwnerCheck",
      (${archivedUnsettledLinkSql})
        AND (t.assignee_agent_id = w.agent_id OR t.assignee_user_id IS NOT NULL)
        AND w.awaiting_answer_at IS NULL AS "archivedUnsettled",
      t.assignee_user_id IS NULL AND t.status IN ('in_progress', 'review') AND l.state = 'working' AND l.waiting_kind IS NULL
        AND l.last_checked_at >= now() - interval '2 minutes' AND l.updated_at >= now() - interval '15 minutes'
        AND d.withdrawn_at IS NULL AND d.released_at IS NULL AND d.last_run_id IS NOT NULL
        AND l.fenced_at IS NULL AND l.request_hint_at IS NULL AND d.work_unit_id IS NULL
        AND EXISTS (SELECT 1 FROM workflow_progress_cursors progress WHERE progress.writer_id = d.id
          AND progress.turn = d.last_run_id AND progress.monitor_id = ':ticket' AND progress.concern IS NULL
          AND progress.activity_at BETWEEN now() - interval '15 minutes' AND now()
          AND progress.checked_at >= l.updated_at)
        AND NOT EXISTS (SELECT 1 FROM dev_ticket_writers other
          WHERE other.work_id = w.id AND other.id <> d.id AND other.released_at IS NULL)
        AND d.pending_turn IS NULL
        AND ((d.pr_number IS NULL AND d.publication IS NULL AND w.last_pr_state IS NULL)
          OR (d.pr_number IS NOT NULL
            AND lower(COALESCE(d.feedback_state#>>'{snapshot,state}', w.last_pr_state, 'open')) NOT IN ('merged', 'closed')))
        AND w.awaiting_answer_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM dev_ticket_coordination q WHERE q.writer_id = d.id
          AND q.kind = 'question' AND q.status IN ('open','human','ready','sending'))
        AS progressing,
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
      d.intent ? 'originalEnvironmentId' AND d.work_unit_id IS NULL AND w.awaiting_answer_at IS NULL
        AND d.intent->>'importSuccessor' IS NULL AND d.pr_number IS NOT NULL AND EXISTS (
          SELECT 1 FROM dev_ticket_turns x WHERE x.writer_id = d.id AND x.receipt->>'mode' = 'transferred'
          AND (d.intent->'transferSettlements'->(x.request_key::text)->>'sha' IS DISTINCT FROM d.feedback_state->>'mergeWake'
            OR d.intent->'transferSettlements'->(x.request_key::text)->>'step' IS DISTINCT FROM 'confirmed')
        ) AS "transferPending",
      (d.intent->>'importToken' IS NOT NULL OR d.intent->'importAttempt'->>'token' IS NOT NULL
        OR d.intent->>'unsettledImportAt' > to_char(now() AT TIME ZONE 'UTC' - interval '1 hour',
          'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
        AND d.intent->>'importSuccessor' IS NULL
        AND (d.intent#>>'{importSettlement,sha}' IS DISTINCT FROM d.feedback_state->>'mergeWake'
          OR d.intent#>>'{importSettlement,token}' IS DISTINCT FROM
            COALESCE(d.intent#>>'{importAttempt,token}', d.intent->>'importToken')) AS "importPending"
    FROM agent_ticket_work w JOIN tasks t ON t.id = w.task_id AND t.organization_id = w.organization_id
      AND t.project_id = w.project_id AND (t.assignee_agent_id IS NULL OR t.assignee_agent_id = w.agent_id)
    JOIN agent_triggers a ON a.id = w.trigger_id AND a.agent_id = w.agent_id
      AND a.enabled AND a.retired_at IS NULL AND a.status = 'active' AND a.type = 'ticket_changed'
    JOIN dev_ticket_writers d ON d.work_id = w.id AND d.task_id = t.id AND d.source = 't3'
      AND d.organization_id = w.organization_id AND d.team_id = ${fence.teamId}::uuid AND d.project_id = w.project_id
      AND d.agent_id = w.agent_id AND d.assignment_revision = t.assignment_revision
      AND d.generation = t.start_generation
    JOIN dev_thread_links l ON l.id = d.id AND l.thread_id = d.session_id AND l.agent_id = d.agent_id
      AND l.organization_id = d.organization_id AND l.team_id = d.team_id AND l.project_id = d.project_id
      AND l.task_id = d.task_id AND l.environment_id::text = d.intent->>'environmentId'
      AND l.remote_project_id = d.intent->>'t3ProjectId'
    WHERE w.id = ${scope.workId}::uuid AND w.task_id = ${scope.taskId}::uuid AND w.agent_id = ${scope.agentId}::uuid
      AND w.organization_id = ${scope.organizationId}::uuid AND w.project_id = ${scope.projectId}::uuid
      AND w.status = 'active' AND w.ended_at IS NULL AND t.archived_at IS NULL
      AND (t.assignee_user_id IS NULL OR (t.assignee_agent_id IS NULL AND t.assignee_user_id = w.started_by_user_id))
      AND (t.team_id IS NULL OR t.team_id = d.team_id)
      AND t.status IN ('in_progress','review') AND w.delivery_receipt->>'hold' IS NULL
      AND w.delivery_receipt->>'deliveryPolicy' IS NULL`
  const visible: Facts[] = []
  for (const row of facts) {
    if (!row.progressing && !sessionCheckNote(row)) continue
    const archive = row.archivedUnsettled || row.retirementOwnerCheck
    if (await readableSession(db, row.id, scope.workId, archive)) visible.push(row)
  }
  const notes = [...new Set(visible.map(sessionCheckNote).filter(Boolean))]
  if (await sharedSessionBlocked(db, scope.workId, fence.teamId)) {
    notes.push('A shared session may be blocked. Check its owner ticket. Only that ticket can direct the writer.')
  }
  if (!notes.length) {
    const healthy = visible.length === 1 && visible[0]?.progressing === true
      && facts.every((row) => row.progressing || (row.released && !sessionCheckNote(row)))
    return { note: '', healthy }
  }
  const note = ' ' + notes.join(' ') + ' Use dev_thread_read with references:true to identify all affected sessions. '
    + 'Verify current grants. '
    + 'Resolve blockers in your brief now. Respect holds and project instructions. Escalate once if needed.'
  return { note, healthy: false }
}

export async function checkTicketSession(db: Prisma.TransactionClient, scope: Scope) {
  return (await comparison(db, scope)).note
}

/** Only the platform's hourly safety net may move without a model turn.
 * Consume and replace it atomically under the same locks as a normal wake.
 * Missing evidence, a stalled writer or an explicit check-back always falls through. */
export async function rearmProgressingSession(db: PrismaClient, scope: Scope, reminderId: string, now: Date) {
  return db.$transaction(async tx => {
    const work = await tx.agentTicketWork.findUnique({ where: { id: scope.workId }, select: { triggerId: true } })
    if (!work?.triggerId || !await lockRetainedTicketTrigger(tx, work.triggerId)) return false
    await lockTicketWake(tx, scope.workId, scope.taskId)
    const reminder = await tx.agentReminder.findFirst({ where: { id: reminderId, agentId: scope.agentId,
      workId: scope.workId, work: { triggerId: work.triggerId },
      automaticCheck: true, status: 'pending', dueAt: { lte: now } } })
    if (!reminder) return false
    const result = await comparison(tx, scope)
    if (!result.healthy) return false
    const claimed = await tx.agentReminder.updateMany({ where: { id: reminder.id, status: 'pending' },
      data: { status: 'fired', firedAt: now } })
    if (!claimed.count) return false
    await tx.agentReminder.create({ data: {
      agentId: reminder.agentId, threadId: reminder.threadId, workId: scope.workId,
      automaticCheck: true, note: reminder.note, dueAt: new Date(+now + TICKET_WORK_CHECK_BACK_MAX_MINUTES * 60_000),
    } })
    return true
  })
}

export const settlementBeforeDone = 'If T3 was used, verify original and verified import receipts before Done. '
  + 'Keep missing receipts in Review and recheck within an hour while reconciliation is still active; once an open '
  + 'question or prerequisite blocks progress, let Nessie schedule the next check (up to 12 hours when idle) instead '
  + 'of calling check_back_in(60). '
  + 'If policy or no PR prevents early settlement, check superseded writers first, then ask the owner once for any '
  + 'remaining session. For a confirmed missing original record its absence and verified completion evidence. '
  + 'Offline or missing history is not proof. Never retire to bypass a hold.'
