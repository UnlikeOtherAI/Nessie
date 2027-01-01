import { EXECUTOR_HEARTBEAT_FRESHNESS_MS } from '@nessie/db'
import { Prisma, type PrismaClient } from '@prisma/client'
import { CLOSED_DEPENDENCY_STATUSES } from '@nessie/schemas'

export type TicketWorkIdleBackoffKind = 'idle_review' | 'blocked_idle'

const STALE_LINK_WINDOW_MS = 60 * 60_000

const hasPendingChecks = (raw: unknown): boolean => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false
  const rec = raw as Record<string, unknown>
  return typeof rec['pending'] === 'number' && rec['pending'] > 0
}

const failedChecksCount = (raw: unknown): number => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 0
  const rec = raw as Record<string, unknown>
  return typeof rec['failed'] === 'number' && rec['failed'] > 0 ? rec['failed'] : 0
}

const hasActiveOrFailingChecks = (raw: unknown): boolean =>
  failedChecksCount(raw) > 0 || hasPendingChecks(raw)

const isCleanChecksObject = (raw: unknown): boolean => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false
  const rec = raw as Record<string, unknown>
  return typeof rec['passed'] === 'number'
    && typeof rec['failed'] === 'number' && rec['failed'] === 0
    && typeof rec['pending'] === 'number' && rec['pending'] === 0
}

// The earlier writer must be fully released. A failed launch without a
// physical thread or an unrelated work unit cannot replace it.
export const supersededWriterSql = Prisma.sql`
  d.released_at IS NOT NULL AND d.withdrawn_at IS NOT NULL AND d.work_unit_id IS NULL
  AND d.session_id IS NOT NULL AND d.last_run_id IS NOT NULL AND d.source = 't3'
  AND EXISTS (SELECT 1 FROM dev_ticket_writers later
    WHERE later.work_id = d.work_id AND later.task_id = d.task_id AND later.agent_id = d.agent_id
      AND later.team_id = d.team_id AND later.organization_id = d.organization_id AND later.project_id = d.project_id
      AND later.assignment_revision = d.assignment_revision AND later.generation = d.generation
      AND later.work_unit_id IS NULL AND later.created_at > d.created_at AND later.source = 't3'
      AND later.session_id IS NOT NULL AND later.last_run_id IS NOT NULL AND later.id <> d.id
      AND (later.session_id <> d.session_id OR later.machine_id <> d.machine_id))`

// A PR-carrying superseded writer may retire only when a later implementer on
// the exact same assignment and branch took over that PR via verifiedTransfer.
export const transferredPullWriterSql = Prisma.sql`
  d.pr_number IS NOT NULL AND EXISTS (SELECT 1 FROM dev_ticket_writers later
    WHERE later.work_id = d.work_id AND later.task_id = d.task_id AND later.agent_id = d.agent_id
      AND later.team_id = d.team_id AND later.organization_id = d.organization_id AND later.project_id = d.project_id
      AND later.assignment_revision = d.assignment_revision AND later.generation = d.generation
      AND later.branch = d.branch AND later.work_unit_id IS NULL AND later.created_at > d.created_at
      AND later.source = 't3' AND later.session_id IS NOT NULL AND later.last_run_id IS NOT NULL
      AND later.id <> d.id AND (later.session_id <> d.session_id OR later.machine_id <> d.machine_id)
      AND later.intent->'transfer'->>'from' = d.id::text
      AND later.intent->'transfer'->>'number' = d.pr_number::text)`

// Confirmed one-shot retirement reversal waiting on the owner in T3 Code.
export const archiveRetirementOwnerCheckSql = Prisma.sql`
  (jsonb_typeof(d.intent->'archiveRetirement') = 'object'
    AND d.intent->'archiveRetirement'->>'ownerCheckAt' IS NOT NULL)`

// Shared predicate for a superseded archived-without-settlement predecessor
// (expects outer aliases `d` = dev_ticket_writers, `w` = agent_ticket_work, `l` = dev_thread_links).
export const archivedUnsettledLinkSql = Prisma.sql`
  (${supersededWriterSql})
  AND (d.pr_number IS NULL OR ((${transferredPullWriterSql}) AND w.last_pr_state IN ('MERGED', 'CLOSED')))
  AND d.publication IS NULL AND d.pending_turn IS NULL
  AND d.worktree IS NOT NULL AND d.branch IS NOT NULL
  AND NOT (d.intent ? 'importWatch')
  AND NOT (${archiveRetirementOwnerCheckSql})
  AND (((l.organize_state->>'archived' = 'true'
      OR (d.shutdown->>'archived' = 'true' AND COALESCE(d.shutdown->>'missing', 'false') <> 'true'
        AND (l.last_checked_at IS NULL OR l.last_checked_at < d.released_at)))
    AND COALESCE(l.organize_state->>'settled', 'false') = 'false')
    OR d.intent ? 'archiveRetirement')`

// A released PR writer whose last import scan hit a recoverable peer outage needs
// one recheck once any blocking peer reconnects (epoch advances) or returns online
// and unpaused. While the peer stays unchanged/offline, or once acknowledged for a
// recovery check (or settled), 12h backoff holds.
const recoveredImportPeerSql = Prisma.sql`
  (d.pr_number IS NOT NULL
    AND d.work_unit_id IS NULL
    AND d.intent->>'importSuccessor' IS NULL
    AND NOT (d.intent ? 'importSettlement'
      AND d.intent#>>'{importSettlement,sha}' = d.feedback_state->>'mergeWake')
    AND jsonb_typeof(d.intent->'importScanUnavailable') = 'object'
    AND d.intent->'importScanUnavailable'->>'acknowledgedAt' IS NULL
    AND jsonb_typeof(d.intent->'importScanUnavailable'->'peers') = 'array'
    AND EXISTS (
      SELECT 1
      FROM jsonb_array_elements(d.intent->'importScanUnavailable'->'peers') peer
      JOIN executors e ON e.id::text = peer->>'machineId'
        AND e.organization_id = d.organization_id
      JOIN dev_environments env ON env.id::text = peer->>'environmentId'
        AND env.organization_id = d.organization_id
        AND env.team_id = d.team_id
        AND env.machine_id = e.id
      WHERE jsonb_typeof(peer) = 'object'
        AND e.removed_at IS NULL
        AND e.status = 'online'
        AND e.last_seen_at >= now() - (${EXECUTOR_HEARTBEAT_FRESHNESS_MS} * interval '1 millisecond')
        AND e.t3_connect_host IS NOT NULL
        AND e.t3_connect_observed_at >= now() - (${EXECUTOR_HEARTBEAT_FRESHNESS_MS} * interval '1 millisecond')
        AND (e.dev_paused_at IS NULL OR e.dev_paused_until <= now())
        AND e.owner_paused_at IS NULL
        AND (
          peer->>'status' IS DISTINCT FROM 'online'
          OR peer->>'paused' = 'true'
          OR (
            COALESCE(peer->>'epoch', '') ~ '^[0-9]{1,18}$'
            AND e.active_connection_epoch > (peer->>'epoch')::bigint
          )
        )
    ))`

/** Mark any recovered import-scan peer outage on this work as acknowledged for one
 * recheck so a grant-rotated or unreachable-origin ticket never loops hourly. */
export const acknowledgeRecoveredImportPeers = async (
  tx: PrismaClient | Prisma.TransactionClient,
  workId: string,
  now: Date = new Date(),
): Promise<boolean> => {
  const acknowledgedAt = now.toISOString()
  const count = await tx.$executeRaw`
    UPDATE dev_ticket_writers d
    SET intent = jsonb_set(d.intent, '{importScanUnavailable,acknowledgedAt}', to_jsonb(${acknowledgedAt}::text), true)
    WHERE d.work_id = ${workId}::uuid
      AND d.released_at IS NOT NULL
      AND (${recoveredImportPeerSql})
  `
  return count > 0
}

// Released writers that still owe a settlement receipt, import check, transfer
// check, archive retirement, or were reopened and are active again.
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
  OR (${recoveredImportPeerSql})
  OR ((d.intent ? 'archiveRetirement') AND NOT (${archiveRetirementOwnerCheckSql}))
  OR EXISTS (
    SELECT 1 FROM dev_thread_links l
    WHERE l.id = d.id
      AND (l.state IN ('starting', 'working', 'waiting') OR (${archivedUnsettledLinkSql}))
  )`

const feedbackOutboxPresentSql = Prisma.sql`
  (d.feedback_state ? 'outbox' AND d.feedback_state->'outbox' <> 'null'::jsonb)`

// A failed check is already notified when the same head, check key, and non-empty
// check run id were recorded as failed (not a pending rerun) in `notified` with no
// pending outbox. Wrapped in COALESCE so SQL NULLs never fail open under NOT (...).
const alreadyNotifiedFailedCheckSql = Prisma.sql`
  COALESCE((
    NOT (${feedbackOutboxPresentSql})
    AND COALESCE(d.feedback_state#>>'{snapshot,head}', '') <> ''
    AND d.feedback_state#>>'{notified,head}' = d.feedback_state#>>'{snapshot,head}'
    AND jsonb_typeof(d.feedback_state->'notified'->'checks') = 'object'
    AND COALESCE(chk.value->>'id', '') <> ''
    AND d.feedback_state->'notified'->'checks'->(chk.key)->>'state' = 'failed'
    AND d.feedback_state->'notified'->'checks'->(chk.key)->>'id' = chk.value->>'id'
    AND d.feedback_state->'notified'->'checks'->(chk.key)->>'rerun' IS DISTINCT FROM 'true'
  ), false)`

const prFeedbackTightensSql = Prisma.sql`
  d.feedback_state->>'status' IS DISTINCT FROM 'confirmed'
  OR (${feedbackOutboxPresentSql})
  OR lower(COALESCE(d.feedback_state#>>'{snapshot,state}', '')) = 'merged'
  OR EXISTS (
    SELECT 1 FROM jsonb_array_elements_text(
      COALESCE(d.feedback_state->'snapshot'->'incomplete', '[]'::jsonb)
    ) lane
    WHERE lane IN ('actions', 'statuses')
  )
  OR EXISTS (
    SELECT 1 FROM jsonb_each(
      COALESCE(d.feedback_state->'snapshot'->'checks', '{}'::jsonb)
    ) chk
    WHERE chk.value->>'state' IN ('pending', 'unknown')
      OR (chk.value->>'state' = 'failed' AND NOT (${alreadyNotifiedFailedCheckSql}))
  )`

const openUnitPrChecksSql = Prisma.sql`
  wu.id IS NOT NULL
  AND upper(COALESCE(wu.last_pr_state, '')) NOT IN ('MERGED', 'CLOSED')
  AND wu.last_checks IS NOT NULL
  AND (
    COALESCE((wu.last_checks->>'failed')::int, 0) > 0
    OR COALESCE((wu.last_checks->>'pending')::int, 0) > 0
  )`

async function hasPendingT3Reviewer(
  tx: PrismaClient | Prisma.TransactionClient,
  workId: string,
): Promise<boolean> {
  const [row] = await tx.$queryRaw<Array<{ pending: bigint }>>(Prisma.sql`
    SELECT count(*) AS pending
    FROM dev_usage_threads ut
    JOIN agent_ticket_work w ON w.id = ${workId}::uuid
    WHERE ut.task_id = w.task_id
      AND ut.organization_id = w.organization_id
      AND ut.project_id = w.project_id
      AND ut.role = 'reviewer'
      AND COALESCE(w.delivery_receipt->'t3Review'->>'threadId', '') <> ut.thread_id
      AND NOT EXISTS (
        SELECT 1 FROM workflow_work_units wu
        JOIN dev_ticket_writers dw ON dw.work_unit_id = wu.id AND dw.work_id = w.id
        WHERE COALESCE(wu.delivery_receipt->'t3Review'->>'threadId', '') = ut.thread_id
      )
      AND NOT EXISTS (
        SELECT 1 FROM dev_run_usage u
        WHERE u.usage_thread_id = ut.id AND u.coverage <> 'not_started'
      )
  `)
  return Number(row?.pending ?? 0n) > 0
}

async function hasSingleTransientRunFailure(
  tx: PrismaClient | Prisma.TransactionClient,
  threadId: string,
  agentId: string,
): Promise<boolean> {
  const recent = await tx.run.findMany({
    where: {
      threadId,
      agentId,
      status: { in: ['running', 'waiting_approval', 'waiting_input', 'completed', 'failed', 'cancelled'] },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 2,
    select: { status: true },
  })
  return recent[0]?.status === 'failed' && recent[1]?.status !== 'failed'
}

export const isIdleSettledReviewWork = async (
  tx: PrismaClient | Prisma.TransactionClient,
  workId: string,
): Promise<boolean> => {
  const work = await tx.agentTicketWork.findUnique({
    where: { id: workId },
    select: {
      status: true, endedAt: true, threadId: true, agentId: true, awaitingAnswerAt: true, sessionIds: true,
      lastPrState: true, lastChecks: true,
      task: { select: { status: true, archivedAt: true } },
    },
  })
  if (!work || work.status !== 'active' || work.endedAt !== null || !work.task || work.task.archivedAt !== null
    || work.task.status !== 'review' || work.sessionIds.length > 0) {
    return false
  }
  const prState = (work.lastPrState ?? '').toUpperCase()
  if (prState !== 'MERGED' && prState !== 'CLOSED' && hasActiveOrFailingChecks(work.lastChecks)) {
    return false
  }
  if (await hasPendingT3Reviewer(tx, workId)) return false
  if (await hasSingleTransientRunFailure(tx, work.threadId, work.agentId)) return false
  const [counts] = await tx.$queryRaw<Array<{
    unreleased: bigint; settledOk: bigint; pendingSettlement: bigint; openUnitPrChecks: bigint
  }>>(Prisma.sql`
    SELECT
      count(*) FILTER (WHERE d.released_at IS NULL) AS unreleased,
      count(*) FILTER (
        WHERE d.released_at IS NOT NULL
          AND d.shutdown->>'archived' = 'true'
          AND d.shutdown->>'missing' IS NULL
      ) AS "settledOk",
      count(*) FILTER (WHERE d.released_at IS NOT NULL AND (${pendingSettlementCondition})) AS "pendingSettlement",
      count(*) FILTER (WHERE ${openUnitPrChecksSql}) AS "openUnitPrChecks"
    FROM dev_ticket_writers d
    JOIN agent_ticket_work w ON w.id = d.work_id
    LEFT JOIN workflow_work_units wu ON wu.id = d.work_unit_id
    WHERE d.work_id = ${workId}::uuid
  `)
  if (!counts || Number(counts.unreleased) > 0 || Number(counts.pendingSettlement) > 0
    || Number(counts.openUnitPrChecks) > 0) {
    return false
  }
  return Number(counts.settledOk) > 0 || work.awaitingAnswerAt !== null
}

/**
 * Classifies active ticket work eligible for >60m check-back intervals and 12h
 * automatic fallback checks:
 * - `'idle_review'`: in Review with all coding sessions settled/released (including
 *   after a confirmed settled merge while waiting on human UAT/closure, or when a
 *   superseded archive-retirement reversal has already been escalated to the owner,
 *   unless a peer Computer that blocked a released import scan has since recovered),
 *   or awaiting a human answer with no active sessions, pending reviewers, or open-PR failing CI.
 * - `'blocked_idle'`: in In progress or Review, blocked on open formal prerequisites
 *   or awaiting a human answer, with no active native sessions or pending T3 reviewers,
 *   no merged PR awaiting closure, no unproven/pending/unnotified-failing CI (already-
 *   notified failed checks on the current head with no pending outbox allow backoff;
 *   work-unit failing/pending CI still tightens), no pending settlements, and every
 *   unreleased coding session recently observed cleanly idle. Both `dependency_unblocked`
 *   and human replies wake at once.
 * Either state stays hourly after a single failed wake (e.g. a brief local-host
 * offline blip) and restores 12h backoff after two consecutive failed wakes.
 */
export const isIdleWaitingTicketWork = async (
  tx: PrismaClient | Prisma.TransactionClient,
  workId: string,
  now: Date = new Date(),
): Promise<TicketWorkIdleBackoffKind | null> => {
  if (await isIdleSettledReviewWork(tx, workId)) return 'idle_review'
  const work = await tx.agentTicketWork.findUnique({
    where: { id: workId },
    select: {
      status: true, endedAt: true, taskId: true, threadId: true, agentId: true, awaitingAnswerAt: true,
      sessionIds: true, pullRequestUrl: true, lastPrState: true, lastChecks: true,
      task: { select: { status: true, archivedAt: true } },
    },
  })
  if (!work || work.status !== 'active' || work.endedAt !== null || !work.task || work.task.archivedAt !== null
    || (work.task.status !== 'in_progress' && work.task.status !== 'review')
    || work.sessionIds.length > 0
    || (work.lastPrState ?? '').toUpperCase() === 'MERGED'
    || hasPendingChecks(work.lastChecks)) {
    return null
  }
  const workFailedChecks = failedChecksCount(work.lastChecks)
  const openPrereqs = work.awaitingAnswerAt === null
    ? await tx.taskDependency.count({
        where: {
          taskId: work.taskId,
          dependsOn: { archivedAt: null, status: { notIn: [...CLOSED_DEPENDENCY_STATUSES] } },
        },
      })
    : 1
  if (openPrereqs === 0) return null
  if (await hasPendingT3Reviewer(tx, workId)) return null
  if (await hasSingleTransientRunFailure(tx, work.threadId, work.agentId)) return null
  const staleCutoff = new Date(now.getTime() - STALE_LINK_WINDOW_MS)
  const [counts] = await tx.$queryRaw<Array<{
    matchingWorkPr: bigint; nonIdleUnreleased: bigint; pendingSettlement: bigint
    openUnitPrChecks: bigint; notifiedFailedChecks: bigint
  }>>(Prisma.sql`
    SELECT
      count(*) FILTER (
        WHERE d.released_at IS NULL AND d.work_unit_id IS NULL AND d.pr_number IS NOT NULL
          AND (w.pull_request_url IS NULL OR w.pull_request_url ~ ('/' || d.pr_number::text || '([/?#]|$)'))
      ) AS "matchingWorkPr",
      count(*) FILTER (
        WHERE d.released_at IS NULL AND (
          d.source <> 't3'
          OR d.withdrawn_at IS NOT NULL
          OR d.pending_turn IS NOT NULL
          OR d.publication IS NOT NULL
          OR (d.intent ? 'importWatch')
          OR (wu.id IS NOT NULL AND upper(COALESCE(wu.last_pr_state, '')) = 'MERGED')
          OR (d.pr_number IS NOT NULL AND (${prFeedbackTightensSql}))
          OR NOT EXISTS (
            SELECT 1 FROM dev_thread_links l
            WHERE l.id = d.id
              AND l.state = 'idle'
              AND l.waiting_kind IS NULL
              AND l.request_hint_at IS NULL
              AND l.fenced_at IS NULL
              AND l.last_checked_at IS NOT NULL
              AND l.last_checked_at >= ${staleCutoff}
          )
          OR EXISTS (
            SELECT 1 FROM dev_ticket_coordination c
            WHERE c.writer_id = d.id
              AND c.kind = 'question'
              AND c.status IN ('open', 'human', 'ready', 'sending')
          )
        )
      ) AS "nonIdleUnreleased",
      count(*) FILTER (WHERE d.released_at IS NOT NULL AND (${pendingSettlementCondition})) AS "pendingSettlement",
      count(*) FILTER (WHERE ${openUnitPrChecksSql}) AS "openUnitPrChecks",
      COALESCE(SUM(
        CASE
          WHEN d.released_at IS NULL AND d.work_unit_id IS NULL AND d.pr_number IS NOT NULL
            AND (w.pull_request_url IS NULL OR w.pull_request_url ~ ('/' || d.pr_number::text || '([/?#]|$)'))
            AND d.feedback_state->>'status' = 'confirmed'
          THEN (
            SELECT count(*)
            FROM jsonb_each(COALESCE(d.feedback_state->'snapshot'->'checks', '{}'::jsonb)) chk
            WHERE chk.value->>'state' = 'failed' AND (${alreadyNotifiedFailedCheckSql})
          )
          ELSE 0
        END
      ), 0)::bigint AS "notifiedFailedChecks"
    FROM dev_ticket_writers d
    JOIN agent_ticket_work w ON w.id = d.work_id
    LEFT JOIN workflow_work_units wu ON wu.id = d.work_unit_id
    WHERE d.work_id = ${workId}::uuid
  `)
  if (!counts || Number(counts.nonIdleUnreleased) > 0 || Number(counts.pendingSettlement) > 0
    || Number(counts.openUnitPrChecks) > 0) {
    return null
  }
  const openWorkPr = work.pullRequestUrl !== null && (work.lastPrState ?? '').toUpperCase() !== 'CLOSED'
  let effectiveMatchingWorkPr = Number(counts.matchingWorkPr)
  let effectiveNotifiedFailed = Number(counts.notifiedFailedChecks)
  // A blocked ticket whose matching open-PR writer was cleanly archived/released can still
  // back off to 12h when that newest released writer already confirmed and notified every
  // failed check on its exact pr_head with no pending outbox. A new head pushed after
  // release or a failed retired feedback read always tightens back to <=60m.
  if (openWorkPr && effectiveMatchingWorkPr === 0) {
    const [latestReleased] = await tx.$queryRaw<Array<{
      clean: boolean; headChanged: boolean; unverified: boolean; notifiedFailed: bigint
    }>>(Prisma.sql`
      SELECT
        COALESCE((
          d.shutdown->>'archived' = 'true'
          AND d.shutdown->>'missing' IS NULL
          AND d.pr_head IS NOT NULL
          AND d.feedback_state#>>'{snapshot,head}' = d.pr_head
          AND NOT (${prFeedbackTightensSql})
        ), false) AS clean,
        COALESCE((
          COALESCE(NULLIF(d.feedback_state#>>'{notified,head}', ''), d.pr_head) IS NOT NULL
          AND COALESCE(d.feedback_state#>>'{snapshot,head}', '') <> ''
          AND d.feedback_state#>>'{snapshot,head}'
            <> COALESCE(NULLIF(d.feedback_state#>>'{notified,head}', ''), d.pr_head)
        ), false) AS "headChanged",
        COALESCE(d.feedback_state->>'status' = 'unverified', false) AS unverified,
        CASE
          WHEN d.feedback_state->>'status' = 'confirmed'
          THEN (
            SELECT count(*)
            FROM jsonb_each(COALESCE(d.feedback_state->'snapshot'->'checks', '{}'::jsonb)) chk
            WHERE chk.value->>'state' = 'failed' AND (${alreadyNotifiedFailedCheckSql})
          )
          ELSE 0
        END::bigint AS "notifiedFailed"
      FROM dev_ticket_writers d
      JOIN agent_ticket_work w ON w.id = d.work_id
      WHERE d.work_id = ${workId}::uuid
        AND d.released_at IS NOT NULL
        AND d.work_unit_id IS NULL
        AND d.pr_number IS NOT NULL
        AND w.pull_request_url ~ ('/' || d.pr_number::text || '([/?#]|$)')
      ORDER BY d.created_at DESC, d.id DESC
      LIMIT 1
    `)
    if (latestReleased) {
      if (latestReleased.headChanged || latestReleased.unverified) return null
      if (latestReleased.clean) {
        effectiveMatchingWorkPr = 1
        effectiveNotifiedFailed = Number(latestReleased.notifiedFailed)
      }
    }
  }
  if (workFailedChecks > 0
    && (effectiveMatchingWorkPr === 0 || effectiveNotifiedFailed < workFailedChecks)) {
    return null
  }
  // When the work itself tracks an open PR without a matching verified ticket PR writer,
  // require verified clean check counts rather than null/unknown checks.
  if (openWorkPr && effectiveMatchingWorkPr === 0 && !isCleanChecksObject(work.lastChecks)) return null
  return 'blocked_idle'
}
