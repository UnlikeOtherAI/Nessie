import type { Prisma } from '@prisma/client'
import { ExecutorError } from './executor-errors.js'
import { allowsExternalTicketLaunch, allowsNativeTicketLaunch, isolatedTicketPayload } from './dev-ticket-isolation.js'
import { projectOwningTeamId } from '@nessie/db'
import { ticketWorkSessionOriginsOf, ticketWorkStartReceiptsOf } from './ticket-work-session-origins.js'

type Db = Prisma.TransactionClient
export type WriterScope = {
  workId: string; taskId: string; projectId: string; organizationId: string; teamId: string; agentId: string
}
export type WriterFence = WriterScope & { assignmentRevision: number; generation: number }
type WriterStart = WriterFence & {
  id: string; requestKey: string; source: 'native' | 't3'; machineId: string | null
  workUnitId?: string; canonicalRepository?: string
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
  const unit = start.workUnitId ?? null
  await tx.$queryRaw`SELECT id FROM projects WHERE id = ${start.projectId}::uuid FOR SHARE`
  if (start.source === 't3') await tx.$executeRaw`LOCK TABLE dev_ticket_isolations IN SHARE MODE`
  if (start.source === 't3' && !await allowsExternalTicketLaunch(tx, start.projectId,
    'environmentId' in start.intent && typeof start.intent.environmentId === 'string'
      ? start.intent.environmentId : undefined, start.machineId,
    'repository' in start.intent ? start.intent.repository : undefined)) return false
  const prior = await tx.$queryRaw<{ id: string; workId: string; released: boolean }[]>`
    SELECT id, work_id AS "workId", released_at IS NOT NULL AS released FROM dev_ticket_writers
    WHERE task_id = ${start.taskId}::uuid AND (request_key = ${start.requestKey}::uuid OR
      (released_at IS NULL AND (${unit}::uuid IS NULL OR work_unit_id IS NULL OR work_unit_id = ${unit}::uuid)))`
  if (prior.length) return prior.length === 1 && prior[0]!.id === start.id
    && prior[0]!.workId === start.workId && !prior[0]!.released
  // A daemon can still accept the command after reassignment. A drained old
  // replica may have sent a start without creating a writer row. Look across
  // all assignments, including implementers awaiting a first report.
  const [dispatched] = await tx.$queryRaw<{ id: string }[]>`
    SELECT c.id FROM executor_commands c JOIN executor_bindings b ON b.id = c.binding_id
    JOIN agent_ticket_work a ON a.id = b.ticket_work_id JOIN tool_calls t ON t.id = c.tool_call_id
    LEFT JOIN dev_session_slots s ON s.command_id = c.id
    WHERE a.task_id = ${start.taskId}::uuid AND c.id <> ${start.id}::uuid
      AND c.ticket_start_role IS DISTINCT FROM 'reviewer'
      AND NOT EXISTS (SELECT 1 FROM dev_ticket_writers w WHERE w.id = c.id AND w.released_at IS NOT NULL)
      AND (s.command_id IS NOT NULL OR (c.ticket_start_role IS NOT NULL OR t.tool_name = 'coding_session_start')
        AND c.state IN ('accepted', 'started', 'unknown_outcome')) LIMIT 1`
  if (dispatched) return false
  const works = await tx.agentTicketWork.findMany({ where: { taskId: start.taskId },
    select: { sessionIds: true, sessionOrigins: true } })
  for (const work of works) {
    const origins = ticketWorkSessionOriginsOf(work.sessionOrigins)
    const receipts = ticketWorkStartReceiptsOf(work.sessionOrigins)
    for (const id of new Set([...work.sessionIds, ...Object.keys(receipts), ...Object.keys(origins)])) {
      const origin = origins[id] ?? receipts[id]?.origin
      if (origin?.role === 'reviewer') continue
      const machine = origin?.executorId
      if (!machine) return false
      const indexed = await tx.executorHostSession.findUnique({
        where: { executorId_sessionId: { executorId: machine, sessionId: id } }, select: { status: true },
      })
      if (indexed?.status === 'closed') continue
      // A targeted close can be confirmed before the first index entry.
      if (indexed || !await tx.devTicketWriter.count({ where: { taskId: start.taskId, source: 'native',
        machineId: machine, sessionId: id, releasedAt: { not: null } } })) return false
    }
  }
  const [previous] = await tx.$queryRaw<{ id: string; machineId: string; head: string | null; branch: string | null;
    number: number | null }[]>`
    SELECT id, machine_id AS "machineId", pr_head AS head, branch, pr_number AS number FROM dev_ticket_writers
    WHERE task_id = ${start.taskId}::uuid AND generation = ${start.generation}
      AND (work_unit_id IS NULL OR work_unit_id = ${unit}::uuid OR ${unit}::uuid IS NULL) AND session_id IS NOT NULL AND NOT no_work
    ORDER BY created_at DESC, id LIMIT 1`
  // No implicit transfer. Only a host-confirmed publication of this exact branch can move.
  if (start.transfer) {
    if (!previous || start.source !== 't3' || previous.id !== start.transfer.from
      || previous.head !== start.transfer.head || previous.number !== start.transfer.number
      || !start.branch || previous.branch !== start.branch) return false
  } else if (previous && previous.machineId !== start.machineId) return false
  const [legacy] = await tx.$queryRaw<{ id: string }[]>`
    SELECT l.id FROM dev_thread_links l WHERE l.task_id = ${start.taskId}::uuid AND l.id <> ${start.id}::uuid AND l.fenced_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM dev_ticket_writers w WHERE w.id = l.id) LIMIT 1`
  if (legacy) return false
  return await tx.$executeRaw`
    INSERT INTO dev_ticket_writers (id, work_id, task_id, agent_id, project_id, team_id, organization_id,
      assignment_revision, generation, source, machine_id, request_key, intent, branch, pr_number, pr_head, work_unit_id, canonical_repository)
    VALUES (${start.id}::uuid, ${start.workId}::uuid, ${start.taskId}::uuid, ${start.agentId}::uuid,
      ${start.projectId}::uuid, ${start.teamId}::uuid, ${start.organizationId}::uuid, ${start.assignmentRevision},
      ${start.generation}, ${start.source}, ${start.machineId}::uuid, ${start.requestKey}::uuid,
      ${JSON.stringify(start.intent)}::jsonb, ${start.branch ?? null},
      ${start.transfer?.number ?? null}, ${start.transfer?.head ?? null}, ${unit}::uuid, ${start.canonicalRepository ?? null})
    ON CONFLICT DO NOTHING` === 1
}

export async function nativeWriter(tx: Db, workId: string, executorId: string, commandId: string,
  input: unknown) {
  const command = await tx.executorCommand.findUniqueOrThrow({ where: { id: commandId },
    select: { ticketStartRole: true, argumentDigest: true, toolCallId: true, binding: { select: {
      runId: true, executorId: true, ticketWorkId: true, operationKey: true,
      capabilityRevision: { select: { descriptor: true } },
    } } } })
  const fence = await ticketWriterFence(tx, workId)
  if (!fence || command.binding.ticketWorkId !== workId || command.binding.executorId !== executorId) return false
  await tx.$queryRaw`SELECT id FROM tasks WHERE id = ${fence.taskId}::uuid FOR NO KEY UPDATE`
  await tx.$queryRaw`SELECT id FROM projects WHERE id = ${fence.projectId}::uuid FOR UPDATE`
  await tx.$executeRaw`LOCK TABLE dev_ticket_isolations IN SHARE MODE`
  const policy = await tx.devTicketIsolation.findUnique({ where: { projectId: fence.projectId } })
  if (policy) {
    if (command.ticketStartRole === 'reviewer' || policy.machineId !== executorId) return false
    try {
      await isolatedTicketPayload(tx, command.binding, { args: {
        server: 'coding-sessions', tool: 'session_start', arguments: input,
      } })
    } catch (error) {
      if (error instanceof ExecutorError) return false
      throw error
    }
  } else if (input && typeof input === 'object' && 'ticketIsolation' in input
    || !await allowsNativeTicketLaunch(tx, fence, executorId)) return false
  if (command.ticketStartRole === 'reviewer') {
    if (!await lockWriterFence(tx, fence)) return false
    // Bind the read-only role to this command, independently of any writer
    // on this ticket. A reviewer never gets a branch or a writer claim.
    const bound = JSON.stringify(fence)
    return await tx.$executeRaw`UPDATE executor_commands c SET ticket_reviewer_fence = ${bound}::jsonb
      FROM executor_bindings b WHERE c.id = ${commandId}::uuid AND b.id = c.binding_id
        AND b.ticket_work_id = ${workId}::uuid AND b.executor_id = ${executorId}::uuid
        AND (c.ticket_reviewer_fence IS NULL OR c.ticket_reviewer_fence = ${bound}::jsonb)` === 1
  }
  const args = input && typeof input === 'object' ? input as Record<string, unknown> : {}
  const text = (key: string) => typeof args[key] === 'string' ? args[key] : null
  // The executor row is already locked by reserveDevStart. One checkout serves one live writer.
  const profile = args.ticketIsolation
  const branch = 'nessie/' + fence.taskId + '/' + workId
  if (profile && (typeof profile !== 'object' || !('branch' in profile) || profile.branch !== branch
    || await tx.devTicketWriter.count({ where: { projectId: fence.projectId, releasedAt: null,
      id: { not: commandId } } }))) return false
  return reserveTicketWriter(tx, { ...fence, ...(profile ? { branch } : {}), id: commandId, source: 'native', requestKey: command.toolCallId,
    machineId: executorId, intent: { digest: command.argumentDigest, role: command.ticketStartRole ?? 'implementer',
      runId: command.binding.runId,
      ...(policy ? { isolationRevision: policy.revision, repository: {
        host: policy.host, repositoryId: policy.repositoryId,
      } } : {}),
      root: text('root'), agent: text('agent'),
      model: text('model'), effort: text('effort') } })
}

export async function observeNativeWriter(tx: Db, executorId: string, commandId: string,
  body: Record<string, unknown>) {
  if (typeof body.sessionId !== 'string') return
  await tx.$executeRaw`UPDATE executor_commands SET ticket_reviewer_fence =
    ticket_reviewer_fence || jsonb_build_object('sessionId', ${body.sessionId}::text)
    WHERE id = ${commandId}::uuid AND ticket_start_role = 'reviewer' AND ticket_reviewer_fence IS NOT NULL
      AND NOT (ticket_reviewer_fence ? 'sessionId')`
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
      AND h.closed_at >= w.created_at
      AND h.executor_id = w.machine_id AND h.session_id::text = w.session_id AND h.status = 'closed'`
}

/** A command is matched to its own reservation by command ID for starts,
 * or the exact machine and target session for subsequent operations. */
export async function nativeResultCurrent(tx: Db, workId: string, executorId: string, commandId: string,
  operation = 'session_start', sessionId?: string) {
  const fence = await ticketWriterFence(tx, workId)
  if (!fence || !await lockWriterFence(tx, fence)) return false
  if (operation === 'session_list') return true
  if (operation !== 'session_start' && !sessionId) return false
  const [reviewer] = await tx.$queryRaw<{ id: string }[]>`SELECT c.id FROM executor_commands c
    JOIN executor_bindings b ON b.id = c.binding_id
    WHERE b.ticket_work_id = ${workId}::uuid AND b.executor_id = ${executorId}::uuid
      AND c.ticket_start_role = 'reviewer' AND c.cancel_requested_at IS NULL
      AND c.ticket_reviewer_fence @> ${JSON.stringify(fence)}::jsonb
      AND CASE WHEN ${operation} = 'session_start' THEN c.id = ${commandId}::uuid
        ELSE c.ticket_reviewer_fence->>'sessionId' = ${sessionId ?? null} END LIMIT 1`
  if (reviewer) return true
  const claim = await tx.devTicketWriter.findFirst({ where: {
    ...fence, source: 'native', machineId: executorId, withdrawnAt: null, releasedAt: null,
    ...(operation === 'session_start' ? { id: commandId } : { sessionId }),
  }, select: { id: true } })
  return !!claim
}
