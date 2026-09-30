import { Prisma } from '@prisma/client'
import { appendLearningEvidence, resolveLearningCohort, rememberEventRevision,
  rememberMessageRevision, rememberToolRevision } from '@nessie/memory'
import type { MemorySource } from '@remember-ninja/learning'
import type { RunExecuteJobPayload, RunStatus } from '@nessie/schemas'
import { loadOriginalRunAdmission, MemoryAdmissionIdentityUnavailableError } from './memory-admission-origin.js'

const OBSERVATION = 'learning.run.observed'
const MAX_TOOL_OBSERVATIONS = 98
const observedStatuses = new Set<RunStatus>(['completed', 'failed', 'cancelled', 'waiting_input', 'waiting_approval'])

/** Source references and queue intent commit with the actual run transition. */
export const captureRunLearningEvidence = async (
  tx: Prisma.TransactionClient,
  input: { runId: string; status: RunStatus; source?: RunExecuteJobPayload },
): Promise<void> => {
  if (!observedStatuses.has(input.status)) return
  await tx.$executeRaw(Prisma.sql`LOCK TABLE learning_cohorts IN SHARE MODE`)
  const run = await tx.run.findUniqueOrThrow({ where: { id: input.runId },
    select: { id: true, threadId: true, agentId: true,
      tasks: { select: { id: true }, take: 2 },
      thread: { select: { channel: { select: { organizationId: true } } } } } })
  if (!run.tasks.length || !run.thread) return
  const configured = await tx.learningCohort.findFirst({ where: {
    organizationId: run.thread.channel.organizationId, agentId: run.agentId, mode: 'remember',
  }, select: { id: true } })
  if (!configured) return
  let source: RunExecuteJobPayload
  try {
    source = input.source ?? await loadOriginalRunAdmission(tx, input.runId)
  } catch (error) {
    if (!(error instanceof MemoryAdmissionIdentityUnavailableError)) throw error
    if (run.tasks.length !== 1) return
    await tx.taskEvent.create({ data: { taskId: run.tasks[0]!.id, eventType: 'learning.capture.blocked',
      payload: { runId: run.id, status: input.status, reason: 'original_admission_unavailable' } } })
    return
  }
  const sourceTask = await tx.task.findFirst({ where: { id: source.taskId, runId: run.id }, select: { id: true } })
  if (source.runId !== run.id || source.threadId !== run.threadId || source.agentId !== run.agentId || !sourceTask
    || source.actorContext.tenant.organizationId !== run.thread.channel.organizationId) {
    throw new Error('learning_capture_origin_mismatch')
  }
  const resolution = await resolveLearningCohort(tx, { actorContext: source.actorContext,
    agentId: source.agentId, threadId: source.threadId })
  if (resolution.mode !== 'remember') return
  if (!resolution.cohort) {
    await tx.taskEvent.create({ data: { taskId: source.taskId, eventType: 'learning.capture.blocked',
      payload: { runId: run.id, status: input.status, reason: resolution.unavailableReason } } })
    return
  }
  const prior = await tx.taskEvent.findFirst({ where: { taskId: source.taskId, eventType: OBSERVATION,
    payload: { path: ['status'], equals: input.status } }, select: { id: true } })
  if (prior) return
  const tools = await tx.toolCall.findMany({ where: { runId: run.id, endedAt: { not: null } },
    orderBy: [{ endedAt: 'desc' }, { id: 'desc' }], take: MAX_TOOL_OBSERVATIONS + 1,
    select: { id: true, inputSummary: true, outputPreview: true, success: true, endedAt: true } })
  const observation = await tx.taskEvent.create({ data: { taskId: source.taskId, eventType: OBSERVATION,
    payload: { schemaVersion: 1, runId: run.id, status: input.status,
      observedToolCount: Math.min(tools.length, MAX_TOOL_OBSERVATIONS),
      earlierToolObservationsOmitted: tools.length > MAX_TOOL_OBSERVATIONS,
      taskCompletion: 'not_independently_verified',
      browserState: 'not_independently_verified' } } })
  const sources: MemorySource[] = [{ kind: 'run_event', id: observation.id, rootId: observation.id,
    revision: rememberEventRevision(observation), epoch: 0 }]
  const trigger = await tx.message.findUnique({ where: { id: source.messageId },
    select: { id: true, content: true, editedAt: true, deletedAt: true } })
  if (trigger && !trigger.deletedAt) sources.push({ kind: 'message', id: trigger.id, rootId: trigger.id,
    revision: rememberMessageRevision(trigger), epoch: 0 })
  for (const tool of tools.slice(0, MAX_TOOL_OBSERVATIONS).reverse()) sources.push({
    kind: 'tool_call', id: tool.id, rootId: tool.id, revision: rememberToolRevision(tool), epoch: 0,
  })
  await appendLearningEvidence(tx, { actorContext: source.actorContext, agentId: source.agentId,
    threadId: source.threadId, taskId: source.taskId, runId: source.runId,
    kind: 'run_terminal', eventKey: `run-observation:${run.id}:${input.status}`, sources }, resolution)
}
