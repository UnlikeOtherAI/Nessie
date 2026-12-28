import { Prisma, type PrismaClient } from '@prisma/client'
import {
  assertRunAdmission, enqueueQueueJob, EXECUTOR_TAKEOVER_MS, executorLiveSql,
  IndependentRunAdmissionError, queueJobLiveSql,
  runOrphanedSql, RunAuthorityOriginError, validateRunExecutionOrigin,
} from '@nessie/db'
import { QueueRetryAfterError, type EncryptionKeyRingInput } from '@nessie/runtime'
import { RunExecuteJobPayloadSchema, TICKET_WORK_PURPOSE, TicketChangedStoredConfigSchema } from '@nessie/schemas'
import { ticketInWorkFlow } from '@nessie/team-admin'
import { goalAllowsTicketWake } from '../control/ticket-work-eligibility.js'
import { WORKER_DRAIN_TIMEOUT_REASON } from '../lifecycle.js'
import { loadCrashCheckpoint } from './execute/crash-checkpoint.js'

// A drain deadline can release the queue claim while the last executor
// heartbeat is still fresh. Admission then quite correctly refuses takeover.
// Do not let that no-op consume the only remaining delivery.
export async function guardTicketRedelivery(db: PrismaClient, job: { id: string; attempt: number }, runId: string) {
  if (job.attempt < 2) return
  const [row] = await db.$queryRaw<{ live: boolean }[]>`
    SELECT ${executorLiveSql('r')} AS live FROM runs r
    JOIN queue_jobs q ON q.run_id = r.id
    WHERE r.id = ${runId}::uuid AND r.ticket_work_id IS NOT NULL AND r.status = 'running'
      AND q.id = ${job.id}::uuid AND q.topic = 'run.execute' AND q.status = 'processing'
      AND q.attempt = ${job.attempt}
      AND NOT EXISTS (
        SELECT 1 FROM queue_jobs other WHERE other.run_id = r.id AND other.topic = q.topic AND other.id <> q.id
          AND ${queueJobLiveSql('other')}
          AND (other.status <> 'processing' OR (other.enqueued_at, other.id) > (q.enqueued_at, q.id))
      )`
  if (row) throw new QueueRetryAfterError('Ticket run still owns its executor claim',
    row.live ? EXECUTOR_TAKEOVER_MS + 1_000 : 1_000)
}

// Earlier workers could already have acknowledged this redelivery. Recover
// only a matching, committed checkpoint of the same ticket run and its last
// queue job. Never reconstruct the prompt, mint a new turn or replay a send.
const prefix = 'ticket-drain-recovery:'
const eligible = Prisma.sql`
  FROM runs r
  JOIN agent_ticket_work w ON w.id = r.ticket_work_id AND w.agent_id = r.agent_id
    AND w.thread_id = r.thread_id AND w.trigger_id = r.trigger_id
  JOIN run_checkpoints c ON c.run_id = r.id AND c.crash_executor_token IS NOT NULL
    AND (c.crash_executor_token = r.executor_token
      OR (r.executor_token IS NULL AND r.executor_heartbeat_at IS NULL))
    AND c.agent_id = r.agent_id AND c.thread_id = r.thread_id AND c.organization_id = w.organization_id
  JOIN LATERAL (
    SELECT j.id, j.status, j.attempt, j.max_attempts, j.error_message, j.completed_at, j.payload
    FROM queue_jobs j WHERE j.run_id = r.id AND j.topic = 'run.execute'
    ORDER BY j.enqueued_at DESC, j.id DESC LIMIT 1
  ) q ON TRUE
  WHERE r.status = 'running' AND w.status = 'active' AND w.ended_at IS NULL
    AND r.cancel_requested_at IS NULL AND r.pause_requested_at IS NULL AND r.decided_at IS NULL
    AND r.principal_user_id IS NULL AND r.delegation_root_run_id IS NULL AND r.continuation_of_run_id IS NULL
    AND w.awaiting_answer_at IS NULL AND q.status = 'done' AND q.attempt BETWEEN 2 AND q.max_attempts
    AND q.error_message = ${WORKER_DRAIN_TIMEOUT_REASON}
    AND c.reason = 'crash' AND c.crash_updated_at IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM tool_calls t WHERE t.run_id = r.id AND t.ended_at IS NULL)
    AND NOT EXISTS (SELECT 1 FROM dev_ticket_writers d WHERE d.work_id = w.id
      AND d.released_at IS NULL AND d.pending_turn IS NOT NULL)
    AND (c.crash_state_archive IS NOT NULL OR c.crash_state IS NOT NULL)
    AND ${runOrphanedSql('r')}
    AND NOT EXISTS (SELECT 1 FROM queue_jobs prior WHERE prior.idempotency_key = ${prefix} || q.id::text)`

type Retained = {
  jobId: string; remaining: number; payload: unknown; taskId: string; agentId: string
  projectId: string; organizationId: string
  workId: string; triggerId: string; threadId: string; messageId: string; checkpointTask: string | null
}

// Resuming an admitted turn grants no new delivery authority. A recorded
// merge, review or delivery policy still applies when the agent resumes.
async function stillAssigned(tx: Prisma.TransactionClient, row: Retained) {
  const work = await tx.agentTicketWork.findFirst({ where: {
    id: row.workId, taskId: row.taskId, projectId: row.projectId, organizationId: row.organizationId,
    agentId: row.agentId, triggerId: row.triggerId, threadId: row.threadId, status: 'active',
    endedAt: null, awaitingAnswerAt: null,
    task: { archivedAt: null, projectId: row.projectId, organizationId: row.organizationId },
    trigger: { is: { type: 'ticket_changed', enabled: true, status: 'active', retiredAt: null, agentId: row.agentId } },
  }, select: { id: true, goalMetadata: true, status: true, startedByUserId: true,
    trigger: { select: { config: true, scopeBoardId: true } },
    task: { select: { assigneeAgentId: true, assigneeUserId: true } } } })
  if (!work?.trigger?.scopeBoardId || !goalAllowsTicketWake(work.id, work.status, work.goalMetadata)) return false
  const { config, scopeBoardId: boardId } = work.trigger
  const rule = TicketChangedStoredConfigSchema.safeParse(config)
  if (!rule.success || !await ticketInWorkFlow(tx, { boardId, config, taskId: row.taskId })) return false
  const { assigneeAgentId, assigneeUserId } = work.task
  if (assigneeAgentId) return !assigneeUserId && assigneeAgentId === row.agentId
  const { admission, pickup } = rule.data
  if (admission === 'assignment_and_column' || admission === 'manual' || !pickup) return false
  return assigneeUserId ? work.startedByUserId === assigneeUserId : !pickup.assignOnPickup
}

// The timer walks past unreadable rows. Only Postgres decides ownership and
// deduplicates repairs, so another worker can start from the beginning.
export async function recoverDrainedTicketRuns(db: PrismaClient, ring: EncryptionKeyRingInput,
  page: { after?: string } = {}, limit = 20) {
  const { after } = page
  const candidates = await db.$queryRaw<{ id: string }[]>`
    SELECT r.id ${eligible} ${after ? Prisma.sql`AND r.id > ${after}::uuid` : Prisma.empty}
    ORDER BY r.id LIMIT ${limit}`
  if (candidates.length === limit && candidates.length) page.after = candidates.at(-1)!.id
  else delete page.after
  let count = 0
  for (const { id } of candidates) {
    const admitted = await db.$transaction(async tx => {
      // Take a fresh statement snapshot after the run lock. Another worker
      // may just have reclaimed it, accepted Stop or enqueued a continuation.
      const locked = await tx.$queryRaw`SELECT id FROM runs WHERE id = ${id}::uuid FOR NO KEY UPDATE SKIP LOCKED`
      if (!Array.isArray(locked) || !locked.length) return false
      const [row] = await tx.$queryRaw<Retained[]>`
        SELECT q.id AS "jobId", q.max_attempts - q.attempt + 1 AS remaining, q.payload, c.task_id AS "checkpointTask",
          w.id AS "workId", w.task_id AS "taskId", w.project_id AS "projectId",
          w.organization_id AS "organizationId", r.agent_id AS "agentId", r.thread_id AS "threadId",
          r.trigger_id AS "triggerId", r.trigger_message_id AS "messageId"
        ${eligible} AND r.id = ${id}::uuid`
      if (!row) return false
      const parsed = RunExecuteJobPayloadSchema.safeParse(row.payload)
      if (!parsed.success) return false
      const p = parsed.data
      if (p.runId !== id || p.messageId !== row.messageId || p.threadId !== row.threadId
        || p.agentId !== row.agentId || p.taskId !== row.checkpointTask) return false
      const { actor, actionContext } = p.actorContext
      if (p.principalUserId || actor.actorType !== 'agent' || actor.actorId !== row.agentId
        || actionContext.effectiveUserId || actionContext.purpose !== TICKET_WORK_PURPOSE
        || actionContext.ticketWorkId !== row.workId || !await stillAssigned(tx, row)) return false
      const state = await loadCrashCheckpoint(tx, id, ring).catch(() => null)
      if (!state?.toolResults || !Array.isArray(state.invocations) || !state.messages.length) return false
      // Tool telemetry is recorded *after* the checkpoint and on another
      // clock. Use the dispatch ledger and the recorder's shared call IDs.
      const effects = await tx.runToolEffect.findMany({ where: { runId: id },
        select: { state: true, toolName: true, toolCallId: true } })
      if (effects.some(effect => !['completed', 'failed'].includes(effect.state)
        || state.toolResults[effect.toolCallId]?.toolName !== effect.toolName)) return false
      try {
        const actorContext = await validateRunExecutionOrigin(tx, id, p.actorContext, p)
        const payload = { ...p, actorContext }
        await assertRunAdmission(tx, payload)
        return enqueueQueueJob(tx, { topic: 'run.execute', payload, maxAttempts: row.remaining,
          idempotencyKey: prefix + row.jobId })
      } catch (error) {
        if (error instanceof RunAuthorityOriginError || error instanceof IndependentRunAdmissionError) return false
        throw error
      }
    })
    if (admitted) count++
  }
  return count
}
