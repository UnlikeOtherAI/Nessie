import { randomUUID } from 'node:crypto'
import { Prisma, type DevThreadLink, type PrismaClient } from '@prisma/client'
import { channelInTeamWhere } from '@nessie/db'
import { readRepositorySource, repositoryVerified, TicketChangedStoredConfigSchema } from '@nessie/schemas'
import { currentWriter, currentWorkspace, readWriter, type TicketWriter } from '../run/dev-ticket-writer.js'
import { deliveryReceipt } from '../run/ticket-work-delivery.js'
import type { WorkspaceReader } from '../run/dev-ticket-workspace.js'
import { lockTicketDeliveryTrigger, lockTicketWake } from './ticket-wake-lock.js'
import { goalAllowsTicketWake } from './ticket-work-run.js'

export const feedbackSource = 'repository-feedback'
const pollMs = 10 * 60_000
const retryMs = 60_000

export type FeedbackClaim = { id: string; workTriggerId: string; repositoryTriggerId: string;
  token: string; createdAt: Date; checkedAt: Date }

export const claimRepositoryFeedback = (db: PrismaClient, now: Date, limit = 8) => db.$queryRaw<FeedbackClaim[]>`
  WITH due AS (
    SELECT w.id, work.trigger_id AS work_trigger_id, repo.id AS repository_trigger_id
    FROM dev_ticket_writers w
    JOIN agent_ticket_work work ON work.id = w.work_id AND work.task_id = w.task_id
      AND work.organization_id = w.organization_id AND work.project_id = w.project_id AND work.agent_id = w.agent_id
      AND work.status IN ('active', 'parked', 'waiting_machine') AND work.ended_at IS NULL
    JOIN tasks task ON task.id = w.task_id AND task.archived_at IS NULL
      AND task.assignment_revision = w.assignment_revision AND task.start_generation = w.generation
    JOIN LATERAL (
      SELECT id, launch_revision, config FROM agent_triggers t
      WHERE t.scope_project_id = w.project_id AND t.type = 'webhook' AND t.enabled AND t.status = 'active'
        AND t.retired_at IS NULL AND t.managed_source_key LIKE 'repository:%'
        AND t.config #>> '{repositorySource,teamId}' = w.team_id::text
        AND t.config #>> '{repositorySource,provider}' = w.intent #>> '{repository,provider}'
        AND t.config #>> '{repositorySource,host}' = w.intent #>> '{repository,host}'
        AND t.config #>> '{repositorySource,repositoryId}' = w.intent #>> '{repository,repositoryId}'
      ORDER BY id LIMIT 1
    ) repo ON true
    WHERE w.source = 't3' AND w.pr_number IS NOT NULL AND w.withdrawn_at IS NULL AND w.released_at IS NULL
      AND w.session_id IS NOT NULL AND NOT w.no_work
      AND (w.feedback_checked_at IS NULL OR w.feedback_checked_at <= ${new Date(now.getTime() - pollMs)}
        OR (w.feedback_checked_at <= ${new Date(now.getTime() - retryMs)} AND (
          w.feedback_state ->> 'retry' = 'true'
          OR w.feedback_state ->> 'generation' IS DISTINCT FROM repo.config #>> '{repositorySource,generation}'
          OR w.feedback_state ->> 'launchRevision' IS DISTINCT FROM repo.launch_revision
          OR EXISTS (SELECT 1 FROM agent_trigger_deliveries d WHERE d.trigger_id = repo.id AND d.status = 'pending'
            AND d.launch_revision = repo.launch_revision
            AND d.dedupe_key LIKE 'repository:%' AND d.created_at >= w.created_at
            AND (d.payload->>'number' = w.pr_number::text OR (d.payload->>'number' IS NULL
              AND d.payload->>'sha' IN (w.pr_head, w.feedback_state #>> '{snapshot,head}')))))))
    ORDER BY w.feedback_checked_at NULLS FIRST, w.id LIMIT ${limit} FOR UPDATE OF w SKIP LOCKED
  )
  UPDATE dev_ticket_writers w SET feedback_checked_at = ${now}, feedback_claim = ${randomUUID()}::uuid
  FROM due WHERE w.id = due.id
  RETURNING w.id, w.feedback_claim AS token, w.created_at AS "createdAt", w.feedback_checked_at AS "checkedAt",
    due.work_trigger_id AS "workTriggerId", due.repository_trigger_id AS "repositoryTriggerId"
`

export const lockFeedback = async (tx: Prisma.TransactionClient, claim: FeedbackClaim, writer: TicketWriter) => {
  for (const id of [claim.workTriggerId, claim.repositoryTriggerId].sort()) await lockTicketDeliveryTrigger(tx, id)
  await lockTicketWake(tx, writer.workId, writer.taskId)
  await tx.$queryRaw`SELECT id FROM dev_ticket_writers WHERE id = ${claim.id}::uuid FOR NO KEY UPDATE`
}

export async function readFeedbackScope(db: Prisma.TransactionClient, claim: FeedbackClaim, routes: WorkspaceReader) {
  const writer = await readWriter(db, claim.id)
  if (!writer?.sessionId || !writer.prNumber || !writer.branch || writer.withdrawnAt || writer.releasedAt) return
  const [state, connection, work, link] = await Promise.all([
    db.devTicketWriter.findFirst({ where: { id: claim.id, feedbackClaim: claim.token, noWork: false },
      select: { feedbackState: true } }),
    db.agentTrigger.findFirst({ where: { id: claim.repositoryTriggerId, type: 'webhook', status: 'active', enabled: true,
      retiredAt: null, managedSourceKey: { startsWith: 'repository:' }, scopeProjectId: writer.projectId,
      agent: { organizationId: writer.organizationId, visibility: 'team', deletedAt: null,
        OR: [{ teamId: writer.teamId }, { teamId: null }] },
      targetChannel: { AND: [channelInTeamWhere(writer.teamId)], organizationId: writer.organizationId,
        projectId: writer.projectId, archivedAt: null, deletedAt: null,
        project: { archivedAt: null, deletedAt: null } },
    }, select: { agentId: true, config: true, launchRevision: true, signingSecret: true, targetChannelId: true } }),
    db.agentTicketWork.findFirst({ where: { id: writer.workId, triggerId: claim.workTriggerId, taskId: writer.taskId,
      projectId: writer.projectId, organizationId: writer.organizationId, agentId: writer.agentId, endedAt: null,
      task: { archivedAt: null, assignmentRevision: writer.assignmentRevision, startGeneration: writer.generation,
        projectId: writer.projectId, organizationId: writer.organizationId, assigneeAgentId: writer.agentId },
      trigger: { type: 'ticket_changed', agentId: writer.agentId, enabled: true, status: 'active', retiredAt: null },
    }, select: { status: true, awaitingAnswerAt: true, deliveryReceipt: true, goalMetadata: true, threadId: true,
      task: { select: { status: true } },
      trigger: { select: { config: true, launchRevision: true, targetChannelId: true } } } }),
    db.devThreadLink.findUnique({ where: { id: claim.id } }),
  ])
  const source = readRepositorySource(connection?.config)
  const repo = writer.intent.repository
  if (!state || !connection?.agentId || !connection.targetChannelId || !connection.signingSecret
    || !source || source.testing || !repositoryVerified(source) || source.teamId !== writer.teamId
    || source.projectId !== writer.projectId || source.host !== repo.host || source.provider !== repo.provider
    || source.repositoryId !== repo.repositoryId || source.repository.toLowerCase() !== repo.repository.toLowerCase()
    || source.base !== repo.base || !work?.trigger || !link?.threadId || link.role !== 'implementer'
    || !scopedLink(writer, link) || !await db.agentBinding.count({ where: {
      agentId: connection.agentId, channelId: connection.targetChannelId,
    } }) || !await db.run.count({ where: { id: link.runId, agentId: writer.agentId, ticketWorkId: writer.workId,
      threadId: work.threadId, triggerId: claim.workTriggerId } })) return
  const config = TicketChangedStoredConfigSchema.safeParse(work.trigger.config)
  if (!config.success) return
  if (!['active', 'parked', 'waiting_machine'].includes(work.status)) return
  const route = work.status === 'active' ? await currentWriter(db, writer, link, routes)
    : await currentWorkspace(db, writer, link, routes)
  const parked = work.status !== 'active' || work.task.status === 'awaiting_approval' || !!work.awaitingAnswerAt
    || !!deliveryReceipt.parse(work.deliveryReceipt ?? {}).hold
    || !goalAllowsTicketWake(writer.workId, work.status, work.goalMetadata)
  return { writer, link, route, source, parked, state: state.feedbackState, launchRevision: connection.launchRevision,
    workRevision: work.trigger.launchRevision, workTrigger: { agentId: writer.agentId, config: config.data,
      id: claim.workTriggerId, organizationId: writer.organizationId, targetChannelId: work.trigger.targetChannelId } }
}

function scopedLink(writer: TicketWriter, link: DevThreadLink) {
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
  scope: FeedbackScope, head: string, partial: boolean) {
  await tx.$executeRaw`UPDATE agent_trigger_deliveries SET status = 'delivered', delivered_at = now(),
    payload = payload || jsonb_build_object('feedbackStatus', ${partial ? 'partial' : 'observed'}::text)
    WHERE trigger_id = ${claim.repositoryTriggerId}::uuid AND status = 'pending' AND dedupe_key LIKE 'repository:%'
      AND launch_revision = ${scope.launchRevision} AND payload->>'generation' = ${scope.source.generation}
      AND created_at >= ${claim.createdAt} AND created_at <= ${claim.checkedAt}
      AND (payload->>'number' = ${String(scope.writer.prNumber)} OR (payload->>'number' IS NULL
        AND payload->>'sha' IN (${scope.writer.prHead}, ${head})))`
}
