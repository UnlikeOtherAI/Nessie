import type { Prisma } from '@prisma/client'
import { projectOwningTeamId } from '@nessie/db'
import { ticketWorkSessionOriginsOf } from './ticket-work-session-origins.js'

type Db = Prisma.TransactionClient
export type WriterScope = {
  workId: string; taskId: string; projectId: string; organizationId: string; teamId: string; agentId: string
}
export type WriterFence = WriterScope & { assignmentRevision: number; generation: number }
type WriterStart = WriterFence & {
  id: string; requestKey: string; source: 'native' | 't3'; machineId: string | null
  intent: object; branch?: string; transfer?: { from: string; head: string; number: number }
}

/** Called under the same transaction as the capacity reservation. */
export async function ticketWriterFence(tx: Db, workId: string): Promise<WriterFence | null> {
  const work = await tx.agentTicketWork.findFirst({ where: { id: workId, status: 'active', endedAt: null,
    agent: { deletedAt: null }, task: { archivedAt: null, project: { archivedAt: null, deletedAt: null } } },
    select: { taskId: true, organizationId: true, projectId: true, agentId: true, startGeneration: true,
      task: { select: { projectId: true, organizationId: true, assignmentRevision: true,
        startGeneration: true, assigneeAgentId: true } } } })
  if (!work || work.task.projectId !== work.projectId || work.task.organizationId !== work.organizationId
    || work.task.assigneeAgentId && work.task.assigneeAgentId !== work.agentId
    || work.startGeneration !== null && work.task.startGeneration !== work.startGeneration) return null
  const teamId = await projectOwningTeamId(tx, work.projectId)
  if (!teamId) return null
  return { workId, teamId, taskId: work.taskId, projectId: work.projectId, organizationId: work.organizationId,
    agentId: work.agentId, assignmentRevision: work.task.assignmentRevision, generation: work.task.startGeneration }
}

export function sameWriterFence(a: WriterFence, b: WriterFence | null) {
  return !!b && a.workId === b.workId && a.teamId === b.teamId && a.taskId === b.taskId
    && a.projectId === b.projectId && a.organizationId === b.organizationId && a.agentId === b.agentId
    && a.assignmentRevision === b.assignmentRevision && a.generation === b.generation
}

export async function lockWriterFence(tx: Db, fence: WriterFence) {
  await tx.$queryRaw`SELECT id FROM tasks WHERE id = ${fence.taskId}::uuid FOR SHARE`
  await tx.$queryRaw`SELECT id FROM agent_ticket_work WHERE id = ${fence.workId}::uuid FOR NO KEY UPDATE`
  return sameWriterFence(fence, await ticketWriterFence(tx, fence.workId))
}

/** An unresolved start has exactly the same exclusion power as a running writer.
 * Keep old sessions in the exclusion set during rollout, without inventing a receipt. */
export async function reserveTicketWriter(tx: Db, start: WriterStart) {
  if (!await lockWriterFence(tx, start)) return false
  const prior = await tx.$queryRaw<{ id: string; workId: string; released: boolean }[]>`
    SELECT id, work_id AS "workId", released_at IS NOT NULL AS released FROM dev_ticket_writers
    WHERE task_id = ${start.taskId}::uuid AND (released_at IS NULL OR request_key = ${start.requestKey}::uuid)`
  if (prior.length) return prior.length === 1 && prior[0]!.id === start.id
    && prior[0]!.workId === start.workId && !prior[0]!.released
  const work = await tx.agentTicketWork.findUniqueOrThrow({ where: { id: start.workId },
    select: { sessionIds: true, sessionOrigins: true } })
  const origins = ticketWorkSessionOriginsOf(work.sessionOrigins)
  const historical = work.sessionIds.filter(id => start.source === 't3' || origins[id]?.role !== 'reviewer')
  for (const id of historical) {
    const machine = origins[id]?.executorId
    if (!machine || !await tx.executorHostSession.count({ where: { executorId: machine, sessionId: id,
      status: 'closed' } })) return false
  }
  const [previous] = await tx.$queryRaw<{ id: string; machineId: string; head: string | null; branch: string | null;
    number: number | null }[]>`
    SELECT id, machine_id AS "machineId", pr_head AS head, branch, pr_number AS number FROM dev_ticket_writers
    WHERE task_id = ${start.taskId}::uuid AND generation = ${start.generation} AND session_id IS NOT NULL
    ORDER BY created_at DESC, id LIMIT 1`
  // No implicit transfer. Only a host-confirmed publication of this exact branch can move.
  if (start.transfer) {
    if (!previous || start.source !== 't3' || previous.id !== start.transfer.from
      || previous.head !== start.transfer.head || previous.number !== start.transfer.number
      || !start.branch || previous.branch !== start.branch) return false
  } else if (previous && previous.machineId !== start.machineId) return false
  const [legacy] = await tx.$queryRaw<{ id: string }[]>`
    SELECT l.id FROM dev_thread_links l WHERE l.task_id = ${start.taskId}::uuid AND l.id <> ${start.id}::uuid
      AND l.role = 'implementer' AND l.state <> 'closed'
      AND NOT EXISTS (SELECT 1 FROM dev_ticket_writers w WHERE w.id = l.id) LIMIT 1`
  if (legacy) return false
  return await tx.$executeRaw`
    INSERT INTO dev_ticket_writers (id, work_id, task_id, agent_id, project_id, team_id, organization_id,
      assignment_revision, generation, source, machine_id, request_key, intent, branch, pr_number, pr_head)
    VALUES (${start.id}::uuid, ${start.workId}::uuid, ${start.taskId}::uuid, ${start.agentId}::uuid,
      ${start.projectId}::uuid, ${start.teamId}::uuid, ${start.organizationId}::uuid, ${start.assignmentRevision},
      ${start.generation}, ${start.source}, ${start.machineId}::uuid, ${start.requestKey}::uuid,
      ${JSON.stringify(start.intent)}::jsonb, ${start.branch ?? null},
      ${start.transfer?.number ?? null}, ${start.transfer?.head ?? null})
    ON CONFLICT DO NOTHING` === 1
}

export async function nativeWriter(tx: Db, workId: string, executorId: string, commandId: string,
  input: unknown) {
  const command = await tx.executorCommand.findUniqueOrThrow({ where: { id: commandId },
    select: { ticketStartRole: true, argumentDigest: true, toolCallId: true, binding: { select: { runId: true } } } })
  const fence = await ticketWriterFence(tx, workId)
  if (!fence) return false
  if (command.ticketStartRole === 'reviewer') {
    // Legacy native review is independent. It cannot be used as a second
    // machine with write access to a T3 implementation.
    if (!await lockWriterFence(tx, fence)) return false
    const [t3] = await tx.$queryRaw`SELECT id FROM dev_ticket_writers WHERE task_id = ${fence.taskId}::uuid
      AND source = 't3' AND released_at IS NULL` as { id: string }[]
    return !t3
  }
  const args = input && typeof input === 'object' ? input as Record<string, unknown> : {}
  const text = (key: string) => typeof args[key] === 'string' ? args[key] : null
  return reserveTicketWriter(tx, { ...fence, id: commandId, source: 'native', requestKey: command.toolCallId,
    machineId: executorId, intent: { digest: command.argumentDigest, role: 'implementer', runId: command.binding.runId,
      root: text('root'), agent: text('agent'),
      model: text('model'), effort: text('effort') } })
}

export async function observeNativeWriter(tx: Db, executorId: string, commandId: string,
  body: Record<string, unknown>) {
  if (typeof body.sessionId !== 'string') return
  const configured = { model: typeof body.model === 'string' ? body.model : undefined,
    effort: typeof body.effort === 'string' ? body.effort : undefined }
  await tx.$executeRaw`UPDATE dev_ticket_writers SET session_id = ${body.sessionId},
    configured = coalesce(configured, jsonb_build_object('model', intent->'model', 'effort', intent->'effort')
      || ${JSON.stringify(configured)}::jsonb) WHERE id = ${commandId}::uuid AND source = 'native'
    AND machine_id = ${executorId}::uuid AND (session_id IS NULL OR session_id = ${body.sessionId})`
}

/** Indexing, cancellation and grant loss alone are not acknowledgements of closure. */
export async function releaseClosedNativeWriters(tx: Db, executorId: string) {
  await tx.$executeRaw`UPDATE dev_ticket_writers w SET released_at = now() FROM executor_host_sessions h
    WHERE w.source = 'native' AND w.released_at IS NULL AND w.machine_id = ${executorId}::uuid
      AND h.executor_id = w.machine_id AND h.session_id::text = w.session_id AND h.status = 'closed'`
}

/** Use the daemon command id for a start, the binding's work id for later turns.
 * Never let a result from an earlier generation update the ticket. */
export async function nativeResultCurrent(tx: Db, workId: string, executorId: string, commandId: string) {
  const [claim] = await tx.$queryRaw<(WriterFence & { machineId: string; id: string; releasedAt: Date | null })[]>`
    SELECT id, task_id AS "taskId", work_id AS "workId", project_id AS "projectId",
      team_id AS "teamId", organization_id AS "organizationId", agent_id AS "agentId",
      generation, assignment_revision AS "assignmentRevision", machine_id AS "machineId", released_at AS "releasedAt"
    FROM dev_ticket_writers WHERE work_id = ${workId}::uuid AND source = 'native'
      AND (id = ${commandId}::uuid OR released_at IS NULL) ORDER BY (id = ${commandId}::uuid) DESC LIMIT 1`
  if (!claim) return true
  return !claim.releasedAt && claim.machineId === executorId && await lockWriterFence(tx, claim)
}
