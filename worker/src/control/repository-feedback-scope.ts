import { randomUUID } from 'node:crypto'
import { Prisma, type DevThreadLink, type PrismaClient } from '@prisma/client'
import { channelInTeamWhere } from '@nessie/db'
import {
  DevSessionOrganizeStateSchema,
  readRepositorySource,
  repositoryVerified,
  TicketChangedStoredConfigSchema,
} from '@nessie/schemas'
import { currentWriter, currentWorkspace, readWriter, type TicketWriter } from '../run/dev-ticket-writer.js'
import { deliveryReceipt } from '../run/ticket-work-delivery.js'
import type { WorkspaceReader } from '../run/dev-ticket-workspace.js'
import { lockRetainedTicketTrigger, lockTicketWake } from './ticket-wake-lock.js'
import { goalAllowsTicketWake } from './ticket-work-run.js'

export const feedbackSource = 'repository-feedback'
const pollMs = 10 * 60_000
const retryMs = 60_000

export type FeedbackClaim = { id: string; workTriggerId: string | null; repositoryTriggerId: string;
  token: string; createdAt: Date; checkedAt: Date }

export const claimRepositoryFeedback = (db: PrismaClient, now: Date, limit = 8) => db.$queryRaw<FeedbackClaim[]>`
  WITH due AS (
    SELECT w.id, work.trigger_id AS work_trigger_id,
      coalesce(repo.id, (w.feedback_state #>> '{outbox,triggerId}')::uuid) AS repository_trigger_id,
      least(w.created_at, work.created_at, coalesce(original.created_at, w.created_at)) AS feedback_from
    FROM dev_ticket_writers w
    JOIN agent_ticket_work work ON work.id = w.work_id AND work.task_id = w.task_id
      AND work.organization_id = w.organization_id AND work.project_id = w.project_id AND work.agent_id = w.agent_id
    JOIN tasks task ON task.id = w.task_id
    LEFT JOIN dev_ticket_writers original ON original.id::text = w.intent #>> '{transfer,marker}'
      AND original.task_id = w.task_id AND original.organization_id = w.organization_id
      AND original.team_id = w.team_id AND original.project_id = w.project_id AND original.pr_number = w.pr_number
    LEFT JOIN LATERAL (
      SELECT id, launch_revision FROM agent_triggers t
      WHERE t.scope_project_id = w.project_id AND t.type = 'webhook' AND t.enabled AND t.status = 'active'
        AND t.retired_at IS NULL AND t.managed_source_key LIKE 'repository:%'
        AND t.config #>> '{repositorySource,teamId}' = w.team_id::text
        AND t.config #>> '{repositorySource,provider}' = w.intent #>> '{repository,provider}'
        AND t.config #>> '{repositorySource,host}' = w.intent #>> '{repository,host}'
        AND t.config #>> '{repositorySource,repositoryId}' = w.intent #>> '{repository,repositoryId}'
      ORDER BY id LIMIT 1
    ) repo ON true
    WHERE w.source = 't3' AND w.pr_number IS NOT NULL AND w.session_id IS NOT NULL AND NOT w.no_work
      AND (
        w.feedback_state ? 'outbox'
        OR (w.released_at IS NULL AND w.withdrawn_at IS NULL AND work.ended_at IS NULL AND work.trigger_id IS NOT NULL
          AND work.status IN ('active', 'parked', 'waiting_machine') AND task.archived_at IS NULL
          AND task.assignment_revision = w.assignment_revision AND task.start_generation = w.generation
          AND repo.id IS NOT NULL)
        OR (repo.id IS NOT NULL AND (w.released_at IS NOT NULL OR w.withdrawn_at IS NOT NULL)
          AND (coalesce(w.feedback_state #>> '{snapshot,state}', 'open') = 'open'
            OR (work.status = 'active' AND work.ended_at IS NULL AND w.work_unit_id IS NULL
              AND w.feedback_state #>> '{snapshot,state}' = 'merged'
              AND w.feedback_state #>> '{snapshot,mergeCommit}' IS DISTINCT FROM w.feedback_state->>'mergeWake'))
          AND NOT EXISTS (SELECT 1 FROM dev_ticket_writers successor
            WHERE successor.task_id = w.task_id AND successor.project_id = w.project_id
              AND successor.team_id = w.team_id AND successor.pr_number = w.pr_number
              AND successor.intent #>> '{repository,repositoryId}' = w.intent #>> '{repository,repositoryId}'
              AND coalesce(successor.intent #>> '{transfer,marker}', successor.id::text)
                = coalesce(w.intent #>> '{transfer,marker}', w.id::text)
              AND successor.created_at > w.created_at))
      )
      AND (w.feedback_state ->> 'readAfter' IS NULL OR w.feedback_state ->> 'readAfter' <= ${now.toISOString()}
        OR w.pending_turn IS NOT NULL)
      AND (w.feedback_checked_at IS NULL OR w.feedback_checked_at <= ${new Date(now.getTime() - pollMs)}
        OR (w.feedback_checked_at <= ${new Date(now.getTime() - retryMs)} AND EXISTS (
          SELECT 1 FROM agent_trigger_deliveries d WHERE d.trigger_id = repo.id AND d.status = 'pending'
            AND d.launch_revision = repo.launch_revision
            AND d.dedupe_key LIKE 'repository:%'
            AND d.created_at >= least(w.created_at, work.created_at, coalesce(original.created_at, w.created_at))
            AND (d.payload->>'number' = w.pr_number::text OR (d.payload->>'number' IS NULL
              AND d.payload->>'sha' IN (w.pr_head, w.feedback_state #>> '{snapshot,head}'))))))
    ORDER BY w.feedback_checked_at NULLS FIRST, w.id LIMIT ${limit} FOR UPDATE OF w SKIP LOCKED
  )
  UPDATE dev_ticket_writers w SET feedback_checked_at = ${now}, feedback_claim = ${randomUUID()}::uuid
  FROM due WHERE w.id = due.id
  RETURNING w.id, w.feedback_claim AS token, due.feedback_from AS "createdAt", w.feedback_checked_at AS "checkedAt",
    due.work_trigger_id AS "workTriggerId", due.repository_trigger_id AS "repositoryTriggerId"
`

export async function lockFeedbackTriggers(tx: Prisma.TransactionClient, claim: FeedbackClaim, previous?: string) {
  const ids = [claim.workTriggerId, claim.repositoryTriggerId, previous]
  const triggers = [...new Set(ids.filter((id): id is string => typeof id === 'string'))].sort()
  for (const id of triggers) await lockRetainedTicketTrigger(tx, id)
}

export async function lockFeedbackWork(tx: Prisma.TransactionClient, claim: FeedbackClaim, writer: TicketWriter) {
  await lockTicketWake(tx, writer.workId, writer.taskId)
  await tx.$queryRaw`SELECT id FROM dev_ticket_writers WHERE id = ${claim.id}::uuid FOR NO KEY UPDATE`
}

export async function lockFeedback(tx: Prisma.TransactionClient, claim: FeedbackClaim, writer: TicketWriter,
  previousTriggerId?: string) {
  await lockFeedbackTriggers(tx, claim, previousTriggerId)
  await lockFeedbackWork(tx, claim, writer)
}

export async function readFeedbackRepository(db: Prisma.TransactionClient, claim: FeedbackClaim, writer: TicketWriter) {
  const connection = await db.agentTrigger.findFirst({ where: { id: claim.repositoryTriggerId, type: 'webhook',
    status: 'active', enabled: true, retiredAt: null, managedSourceKey: { startsWith: 'repository:' },
    scopeProjectId: writer.projectId, agent: { organizationId: writer.organizationId, visibility: 'team', deletedAt: null,
      OR: [{ teamId: writer.teamId }, { teamId: null }] },
    targetChannel: { AND: [channelInTeamWhere(writer.teamId, null)], organizationId: writer.organizationId,
      projectId: writer.projectId, archivedAt: null, deletedAt: null, project: { archivedAt: null, deletedAt: null } },
  }, select: { agentId: true, config: true, launchRevision: true, signingSecret: true, targetChannelId: true } })
  const source = readRepositorySource(connection?.config)
  const repo = writer.intent.repository
  if (!connection?.agentId || !connection.targetChannelId || !connection.signingSecret
    || !source || source.testing || !repositoryVerified(source) || source.teamId !== writer.teamId
    || source.projectId !== writer.projectId || source.host !== repo.host || source.provider !== repo.provider
    || source.repositoryId !== repo.repositoryId || source.repository.toLowerCase() !== repo.repository.toLowerCase()
    || source.base !== repo.base || !await db.agentBinding.count({ where: {
      agentId: connection.agentId, channelId: connection.targetChannelId,
    } })) return
  return { source, launchRevision: connection.launchRevision }
}

export async function readFeedbackScope(db: Prisma.TransactionClient, claim: FeedbackClaim, routes: WorkspaceReader) {
  const writer = await readWriter(db, claim.id)
  const workTriggerId = claim.workTriggerId
  if (!workTriggerId || !writer?.sessionId || !writer.prNumber || !writer.branch
    || writer.withdrawnAt || writer.releasedAt) return
  const [state, repository, work, link, incompleteBlockers] = await Promise.all([
    db.devTicketWriter.findFirst({ where: { id: claim.id, feedbackClaim: claim.token, noWork: false },
      select: { feedbackState: true } }),
    readFeedbackRepository(db, claim, writer),
    db.agentTicketWork.findFirst({ where: { id: writer.workId, triggerId: workTriggerId, taskId: writer.taskId,
      projectId: writer.projectId, organizationId: writer.organizationId, agentId: writer.agentId, endedAt: null,
      task: { archivedAt: null, assignmentRevision: writer.assignmentRevision, startGeneration: writer.generation,
        projectId: writer.projectId, organizationId: writer.organizationId, assigneeAgentId: writer.agentId },
      trigger: { type: 'ticket_changed', agentId: writer.agentId, enabled: true, status: 'active', retiredAt: null },
    }, select: { status: true, awaitingAnswerAt: true, deliveryReceipt: true, goalMetadata: true, threadId: true,
      task: { select: { status: true } },
      trigger: { select: { config: true, launchRevision: true, targetChannelId: true } } } }),
    db.devThreadLink.findUnique({ where: { id: claim.id } }),
    db.taskDependency.count({
      where: { taskId: writer.taskId, dependsOn: { archivedAt: null, status: { not: 'done' } } },
    }),
  ])
  if (!state || !repository || !work?.trigger || !link?.threadId || link.role !== 'implementer'
    || !scopedLink(writer, link) || !await db.run.count({ where: { id: link.runId, agentId: writer.agentId,
      ticketWorkId: writer.workId, threadId: work.threadId, triggerId: workTriggerId } })) return
  const config = TicketChangedStoredConfigSchema.safeParse(work.trigger.config)
  if (!config.success) return
  if (!['active', 'parked', 'waiting_machine'].includes(work.status)) return
  const route = work.status === 'active' ? await currentWriter(db, writer, link, routes)
    : await currentWorkspace(db, writer, link, routes)
  const snoozedUntil = DevSessionOrganizeStateSchema.safeParse(link.organizeState).data?.snoozedUntil
  const snoozed = typeof snoozedUntil === 'string' && Date.parse(snoozedUntil) > Date.now()
  const parked = work.status !== 'active' || work.task.status === 'awaiting_approval' || !!work.awaitingAnswerAt
    || !!deliveryReceipt.parse(work.deliveryReceipt ?? {}).hold
    || snoozed || incompleteBlockers > 0
    || !goalAllowsTicketWake(writer.workId, work.status, work.goalMetadata)
  return { writer, link, route, ...repository, parked, state: state.feedbackState,
    workRevision: work.trigger.launchRevision, workTrigger: { agentId: writer.agentId, config: config.data,
      id: workTriggerId, organizationId: writer.organizationId, targetChannelId: work.trigger.targetChannelId } }
}

export function scopedLink(writer: TicketWriter, link: DevThreadLink) {
  return link.threadId === writer.sessionId && link.taskId === writer.taskId && link.agentId === writer.agentId
    && link.organizationId === writer.organizationId && link.teamId === writer.teamId
    && link.projectId === writer.projectId
    && link.environmentId === writer.intent.environmentId && link.remoteProjectId === writer.intent.t3ProjectId
}

export type FeedbackScope = NonNullable<Awaited<ReturnType<typeof readFeedbackScope>>>
export const sameFeedbackScope = (a: FeedbackScope, b: FeedbackScope) => a.launchRevision === b.launchRevision
  && a.source.generation === b.source.generation && a.workRevision === b.workRevision
  && a.writer.prNumber === b.writer.prNumber && a.writer.prHead === b.writer.prHead
  && a.writer.lastRunId === b.writer.lastRunId && a.link.credentialDigest === b.link.credentialDigest

/** Expire hints we could not associate with an active writer. The independent
 * scheduled read continues even after a sender stops retrying. */
export const expireRepositoryHints = (db: PrismaClient, now: Date) => db.$executeRaw`
  WITH stale AS (
    SELECT d.id FROM agent_trigger_deliveries d JOIN agent_triggers t ON t.id = d.trigger_id
    LEFT JOIN dev_ticket_writers w ON w.id::text = d.subject_key AND d.source = ${feedbackSource}
    LEFT JOIN tasks task ON task.id = w.task_id
    WHERE d.status = 'pending' AND ((d.dedupe_key LIKE 'repository:%'
      AND (d.created_at < ${new Date(now.getTime() - 60 * 60_000)} OR NOT t.enabled
        OR t.launch_revision <> d.launch_revision OR t.retired_at IS NOT NULL))
      OR (d.source = ${feedbackSource} AND (w.id IS NULL OR w.withdrawn_at IS NOT NULL OR w.released_at IS NOT NULL
        OR ((NOT t.enabled OR t.launch_revision <> d.launch_revision OR t.retired_at IS NOT NULL)
          AND d.id::text IS DISTINCT FROM w.feedback_state #>> '{outbox,historyId}')
        OR task.archived_at IS NOT NULL OR task.assignment_revision <> w.assignment_revision
        OR task.start_generation <> w.generation)))
    ORDER BY d.created_at LIMIT 200 FOR UPDATE OF d SKIP LOCKED
  )
  UPDATE agent_trigger_deliveries d SET status = 'skipped', delivered_at = ${now},
    payload = d.payload || CASE WHEN d.source = ${feedbackSource} THEN '{"status":"superseded"}'::jsonb
      ELSE '{"feedbackStatus":"unmatched"}'::jsonb END
  FROM stale WHERE d.id = stale.id
`

export async function settleRepositoryHints(tx: Prisma.TransactionClient, claim: FeedbackClaim,
  scope: Pick<FeedbackScope, 'launchRevision' | 'source' | 'writer'>, head: string, partial: boolean) {
  await tx.$executeRaw`UPDATE agent_trigger_deliveries SET status = 'delivered', delivered_at = now(),
    payload = payload || jsonb_build_object('feedbackStatus', ${partial ? 'partial' : 'observed'}::text)
    WHERE trigger_id = ${claim.repositoryTriggerId}::uuid AND status = 'pending' AND dedupe_key LIKE 'repository:%'
      AND launch_revision = ${scope.launchRevision} AND payload->>'generation' = ${scope.source.generation}
      AND created_at >= ${claim.createdAt} AND created_at <= ${claim.checkedAt}
      AND (payload->>'number' = ${String(scope.writer.prNumber)} OR (payload->>'number' IS NULL
        AND payload->>'sha' IN (${scope.writer.prHead}, ${head})))`
}
