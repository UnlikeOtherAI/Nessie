import { Prisma, type PrismaClient } from '@prisma/client'
import { CLOSED_DEPENDENCY_STATUSES } from '@nessie/schemas'

export type TicketWorkIdleBackoffKind = 'idle_review' | 'blocked_idle'

const hasActiveOrFailingChecks = (raw: unknown): boolean => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false
  const rec = raw as Record<string, unknown>
  return (typeof rec['failed'] === 'number' && rec['failed'] > 0)
    || (typeof rec['pending'] === 'number' && rec['pending'] > 0)
}

// Released writers that still owe a settlement receipt, import check, transfer
// check, or archive retirement must remain on the hourly safety net.
const pendingSettlementCondition = Prisma.sql`
  (d.feedback_state ? 'mergeWake'
    AND d.feedback_state->>'settledMerge' IS DISTINCT FROM d.feedback_state->>'mergeWake')
  OR d.shutdown->>'missing' IS NOT NULL
  OR (d.pr_number IS NOT NULL
    AND (d.shutdown IS NULL OR d.shutdown->>'archived' IS DISTINCT FROM 'true'))
  OR (d.intent ? 'originalEnvironmentId' AND d.work_unit_id IS NULL
    AND d.intent->>'importSuccessor' IS NULL AND d.pr_number IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM dev_ticket_turns x
      WHERE x.writer_id = d.id AND x.receipt->>'mode' = 'transferred'
        AND (d.intent->'transferSettlements'->(x.request_key::text)->>'sha'
            IS DISTINCT FROM d.feedback_state->>'mergeWake'
          OR d.intent->'transferSettlements'->(x.request_key::text)->>'step'
            IS DISTINCT FROM 'confirmed')
    ))
  OR ((d.intent->>'importToken' IS NOT NULL
      OR d.intent->'importAttempt'->>'token' IS NOT NULL
      OR d.intent->>'unsettledImportAt' > to_char(now() AT TIME ZONE 'UTC' - interval '1 hour',
        'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
    AND d.intent->>'importSuccessor' IS NULL
    AND (d.intent#>>'{importSettlement,sha}' IS DISTINCT FROM d.feedback_state->>'mergeWake'
      OR d.intent#>>'{importSettlement,token}' IS DISTINCT FROM
        COALESCE(d.intent#>>'{importAttempt,token}', d.intent->>'importToken')))
  OR ((d.pr_number IS NULL OR EXISTS (
      SELECT 1 FROM dev_ticket_writers later
      WHERE later.work_id = d.work_id AND later.task_id = d.task_id AND later.agent_id = d.agent_id
        AND later.team_id = d.team_id AND later.organization_id = d.organization_id
        AND later.project_id = d.project_id AND later.assignment_revision = d.assignment_revision
        AND later.generation = d.generation AND later.branch = d.branch
        AND later.work_unit_id IS NULL AND later.created_at > d.created_at
        AND later.source = 't3' AND later.session_id IS NOT NULL AND later.last_run_id IS NOT NULL
        AND later.id <> d.id AND (later.session_id <> d.session_id OR later.machine_id <> d.machine_id)
        AND later.intent->'transfer'->>'from' = d.id::text
        AND later.intent->'transfer'->>'number' = d.pr_number::text
    ))
    AND d.publication IS NULL AND d.pending_turn IS NULL
    AND d.worktree IS NOT NULL AND d.branch IS NOT NULL
    AND NOT (d.intent ? 'importWatch')
    AND (d.intent ? 'archiveRetirement' OR EXISTS (
      SELECT 1 FROM dev_thread_links l
      WHERE l.id = d.id
        AND (l.organize_state->>'archived' = 'true'
          OR (d.shutdown->>'archived' = 'true' AND COALESCE(d.shutdown->>'missing', 'false') <> 'true'
            AND (l.last_checked_at IS NULL OR l.last_checked_at < d.released_at)))
        AND COALESCE(l.organize_state->>'settled', 'false') = 'false'
    )))
`

export const isIdleSettledReviewWork = async (
  tx: PrismaClient | Prisma.TransactionClient,
  workId: string,
): Promise<boolean> => {
  const work = await tx.agentTicketWork.findUnique({
    where: { id: workId },
    select: { awaitingAnswerAt: true, task: { select: { status: true } } },
  })
  if (!work || work.task?.status !== 'review') return false
  const [counts] = await tx.$queryRaw<Array<{
    unreleased: bigint; settledOk: bigint; pendingSettlement: bigint
  }>>(Prisma.sql`
    SELECT
      count(*) FILTER (WHERE d.released_at IS NULL) AS unreleased,
      count(*) FILTER (
        WHERE d.released_at IS NOT NULL
          AND d.shutdown->>'archived' = 'true'
          AND d.shutdown->>'missing' IS NULL
      ) AS "settledOk",
      count(*) FILTER (WHERE d.released_at IS NOT NULL AND (${pendingSettlementCondition})) AS "pendingSettlement"
    FROM dev_ticket_writers d
    WHERE d.work_id = ${workId}::uuid
  `)
  if (!counts || Number(counts.unreleased) > 0 || Number(counts.pendingSettlement) > 0) return false
  return Number(counts.settledOk) > 0 || work.awaitingAnswerAt !== null
}

/**
 * Classifies active ticket work eligible for >60m check-back intervals and 12h
 * automatic fallback checks:
 * - `'idle_review'`: in Review with all coding sessions settled/released (or awaiting answer).
 * - `'blocked_idle'`: in In progress or Review, blocked on open formal prerequisites or
 *   awaiting a human answer, with no failing checks, no merged PR awaiting closure, no
 *   pending settlements, and every unreleased coding session cleanly idle. Both unblocking
 *   (`dependency_unblocked`) and human replies wake the ticket immediately.
 */
export const isIdleWaitingTicketWork = async (
  tx: PrismaClient | Prisma.TransactionClient,
  workId: string,
): Promise<TicketWorkIdleBackoffKind | null> => {
  if (await isIdleSettledReviewWork(tx, workId)) return 'idle_review'
  const work = await tx.agentTicketWork.findUnique({
    where: { id: workId },
    select: {
      status: true, endedAt: true, taskId: true, awaitingAnswerAt: true, lastPrState: true, lastChecks: true,
      task: { select: { status: true, archivedAt: true } },
    },
  })
  if (!work || work.status !== 'active' || work.endedAt !== null || !work.task || work.task.archivedAt !== null
    || (work.task.status !== 'in_progress' && work.task.status !== 'review')
    || (work.lastPrState ?? '').toUpperCase() === 'MERGED'
    || hasActiveOrFailingChecks(work.lastChecks)) {
    return null
  }
  const openPrereqs = work.awaitingAnswerAt === null
    ? await tx.taskDependency.count({
        where: {
          taskId: work.taskId,
          dependsOn: { archivedAt: null, status: { notIn: [...CLOSED_DEPENDENCY_STATUSES] } },
        },
      })
    : 1
  if (openPrereqs === 0) return null
  const [counts] = await tx.$queryRaw<Array<{ nonIdleUnreleased: bigint; pendingSettlement: bigint }>>(Prisma.sql`
    SELECT
      count(*) FILTER (
        WHERE d.released_at IS NULL AND (
          d.source <> 't3'
          OR d.withdrawn_at IS NOT NULL
          OR d.pending_turn IS NOT NULL
          OR (d.intent ? 'importWatch')
          OR (d.feedback_state->>'status' = 'confirmed'
            AND d.feedback_state#>>'{snapshot,state}' = 'merged')
          OR NOT EXISTS (
            SELECT 1 FROM dev_thread_links l
            WHERE l.id = d.id
              AND l.state = 'idle'
              AND l.waiting_kind IS NULL
              AND l.request_hint_at IS NULL
              AND l.fenced_at IS NULL
          )
          OR EXISTS (
            SELECT 1 FROM dev_ticket_coordination c
            WHERE c.writer_id = d.id
              AND c.kind = 'question'
              AND c.status IN ('open', 'human', 'ready', 'sending')
          )
        )
      ) AS "nonIdleUnreleased",
      count(*) FILTER (WHERE d.released_at IS NOT NULL AND (${pendingSettlementCondition})) AS "pendingSettlement"
    FROM dev_ticket_writers d
    WHERE d.work_id = ${workId}::uuid
  `)
  if (!counts || Number(counts.nonIdleUnreleased) > 0 || Number(counts.pendingSettlement) > 0) return null
  return 'blocked_idle'
}
