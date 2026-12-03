import { executorLocalMcpObservationIsFresh, enqueueQueueJob } from '@nessie/db'
import {
  assertExecutorCommandBindingCurrent, createExecutorCommand, executorCodingSessionOwnerKey,
  ExecutorError, executorTakesWork, isFirstTicketReviewTurn, isLocalTicketAgent, lockExecutorMutation,
  parseCodingBridgeDocument,
  readExecutorCommandResult, ticketWorkSessionOriginsOf, waitForExecutorCommandResult,
} from '@nessie/executor-manage'
import { QueueRetryAfterError, type EncryptionKeyRingInput, type HumanAuthorityAdmission } from '@nessie/runtime'
import {
  EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME, ExecutorLocalMcpReportSchema, matchesActorAuthorityReference,
  RunExecuteJobPayloadSchema, type AuthorizedActionContext,
} from '@nessie/schemas'
import type { Prisma, PrismaClient } from '@prisma/client'
import { z } from 'zod'

import { kickoffMetadata } from '../control/ticket-work-run.js'
import { executorCommandTtlMs } from './executor-command-timing.js'
import { loadTicketWorkCodingScopes } from './ticket-work-coding-scope.js'
import { deliveryReceipt } from './ticket-work-delivery.js'
import { checkTicketDelivery } from './ticket-work-merged-pr.js'

export const TICKET_REVIEW_STATUS_RETRY_TOPIC = 'ticket-work.review-status-retry'

const retrySchema = z.object({
  deliveryId: z.string().uuid(), organizationId: z.string().uuid(), sessionId: z.string().uuid(),
  sourceCommandId: z.string().uuid(), startCommandId: z.string().uuid(), after: z.string().datetime(),
}).strict()
type ReviewReadRetry = z.infer<typeof retrySchema>

const bridgeOf = (localMcp: unknown) => ExecutorLocalMcpReportSchema.safeParse(localMcp).data
  ?.find(row => row.server === EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME)

const originalTurn = (sessionId: string) => ({ sessionId, status: 'waiting_for_input', turn: 1 })

const retryLater = () => new QueueRetryAfterError('Waiting for the original reviewer status.', 15_000)

const transient = (result: Record<string, unknown> | null) => !result || (result.success === false
  && (result.code === 'EXECUTOR_MCP_UNAVAILABLE' || result.code === 'EXECUTOR_COMMAND_UNKNOWN_OUTCOME'))

const enqueueRetry = (tx: Prisma.TransactionClient, key: string, payload: ReviewReadRetry) => enqueueQueueJob(tx, {
  topic: TICKET_REVIEW_STATUS_RETRY_TOPIC, idempotencyKey: `ticket-review-status:${key}`, payload,
})

/** Commit the recovery with the actual read. A worker crash can neither lose it nor create a second wake. */
export const queueTicketReviewStatusRetry = async (tx: Prisma.TransactionClient, input: {
  actor: AuthorizedActionContext | undefined; executorId: string; ownerKey: string;
  runId: string; commandId: string; args: Record<string, unknown>;
}) => {
  if (!isLocalTicketAgent(input.actor) || input.args.server !== EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME
    || (input.args.tool !== 'session_status' && input.args.tool !== 'session_question_status')) return
  const sessionId = (input.args.arguments as { sessionId?: unknown } | undefined)?.sessionId
  if (typeof sessionId !== 'string') return
  const workId = input.actor.actionContext.ticketWorkId
  const run = await tx.run.findUnique({ where: { id: input.runId }, select: {
    ticketWorkId: true, triggerMessage: { select: { metadata: true } },
    ticketWork: { select: { triggerId: true, deliveryReceipt: true } },
  } })
  const kickoff = kickoffMetadata(run?.triggerMessage?.metadata ?? null)
  const work = run?.ticketWork
  if (run?.ticketWorkId !== workId || kickoff?.workId !== workId || !work?.triggerId
    || !isFirstTicketReviewTurn(work.deliveryReceipt, originalTurn(sessionId))) return
  const event = kickoff.events.find(row => row.reason === 'session_turn_ended'
    && row.session?.sessionId === sessionId && row.session.turn === 1)
  if (!event?.session || !await tx.agentTriggerDelivery.count({ where: {
    id: event.session.deliveryId, triggerId: work.triggerId, status: 'delivered', source: 'session',
    dedupeKey: `session:${sessionId}:1:waiting_for_input`,
  } })) return
  const review = deliveryReceipt.parse(work.deliveryReceipt)
  if (!review.reviewKey || !review.generation || !review.deliveryPolicy || review.reviews?.[sessionId]?.terminal) return
  const start = await tx.executorCommand.findFirst({ where: {
    ticketStartRole: 'reviewer', ticketReviewKey: review.reviewKey, ticketReviewGeneration: review.generation,
    cancelRequestedAt: null, state: 'result_acknowledged', startedAt: { not: null },
    OR: [{ ticketStartSessionId: sessionId }, { ticketStartSessionId: null }],
    binding: { operationKey: 'mcp.call', ticketWorkId: workId, executorId: input.executorId,
      codingSessionOwnerKey: input.ownerKey },
  }, select: { id: true } })
  if (!start) return
  const executor = await tx.executor.findUniqueOrThrow({ where: { id: input.executorId }, select: { localMcp: true } })
  const after = bridgeOf(executor.localMcp)?.observedAt ?? new Date().toISOString()
  await enqueueRetry(tx, start.id, { deliveryId: event.session.deliveryId,
    organizationId: input.actor.tenant.organizationId, sessionId, sourceCommandId: input.commandId,
    startCommandId: start.id, after })
}

const loadRetryTarget = async (db: PrismaClient | Prisma.TransactionClient, retry: ReviewReadRetry) => {
  const source = await db.executorCommand.findUnique({ where: { id: retry.sourceCommandId }, select: {
    bindingId: true, cancelRequestedAt: true, humanAuthority: true, state: true,
    payloadExpiresAt: true, toolCallId: true, toolCall: { select: { toolName: true } },
    binding: { select: { executorId: true, operationKey: true, runId: true,
      ticketWorkId: true, codingSessionOwnerKey: true } },
  } })
  const start = await db.executorCommand.findUnique({ where: { id: retry.startCommandId }, select: {
    ticketStartRole: true, ticketStartSessionId: true, ticketReviewKey: true, ticketReviewGeneration: true,
    cancelRequestedAt: true, state: true, binding: { select: { executorId: true, operationKey: true,
      ticketWorkId: true, codingSessionOwnerKey: true } },
  } })
  if (!source || source.cancelRequestedAt || source.toolCall.toolName !== 'coding_session_wait'
    || source.binding.operationKey !== 'mcp.call' || !start?.ticketReviewKey || !start.ticketReviewGeneration
    || start.cancelRequestedAt || start.ticketStartRole !== 'reviewer' || start.state !== 'result_acknowledged'
    || start.binding.operationKey !== 'mcp.call'
    || (start.ticketStartSessionId && start.ticketStartSessionId !== retry.sessionId)) return
  const { executorId, runId, ticketWorkId: workId, codingSessionOwnerKey: ownerKey } = source.binding
  if (!workId || !ownerKey || start.binding.executorId !== executorId || start.binding.ticketWorkId !== workId
    || start.binding.codingSessionOwnerKey !== ownerKey) return
  const work = await db.agentTicketWork.findFirst({ where: {
    id: workId, status: 'active', organizationId: retry.organizationId, sessionIds: { has: retry.sessionId },
    trigger: { enabled: true, status: 'active' },
  }, select: { agentId: true, deliveryReceipt: true, sessionOrigins: true, triggerId: true } })
  if (!work || !work.triggerId || !isFirstTicketReviewTurn(work.deliveryReceipt, originalTurn(retry.sessionId))) return
  const review = deliveryReceipt.parse(work.deliveryReceipt)
  if (review.reviewKey !== start.ticketReviewKey || review.generation !== start.ticketReviewGeneration
    || review.reviews?.[retry.sessionId]?.terminal || !review.deliveryPolicy) return
  const origin = ticketWorkSessionOriginsOf(work.sessionOrigins)[retry.sessionId]
  if (origin?.role !== 'reviewer' || origin.executorId !== executorId || !origin.actorUserId || !origin.contextId
    || executorCodingSessionOwnerKey(executorId, { actorUserId: origin.actorUserId,
      contextId: origin.contextId, agentId: work.agentId }) !== ownerKey) return
  if (!await db.agentTriggerDelivery.count({ where: { id: retry.deliveryId, status: 'delivered', source: 'session',
    triggerId: work.triggerId, dedupeKey: `session:${retry.sessionId}:1:waiting_for_input` } })) return
  const run = await db.run.findFirst({ where: { id: runId, ticketWorkId: workId, agentId: work.agentId,
    principalUserId: null, cancelRequestedAt: null, pauseRequestedAt: null,
    status: { in: ['running', 'completed', 'failed'] },
  }, select: { triggerMessageId: true } })
  if (!run) return
  const original = await db.queueJob.findFirst({ where: { runId, topic: 'run.execute' },
    orderBy: { enqueuedAt: 'asc' }, select: { payload: true } })
  const saved = RunExecuteJobPayloadSchema.safeParse(original?.payload)
  if (!saved.success || saved.data.messageId !== run.triggerMessageId || !isLocalTicketAgent(saved.data.actorContext)
    || !matchesActorAuthorityReference(source.humanAuthority, saved.data.actorContext)) return
  return { actor: saved.data.actorContext, executorId, key: start.ticketReviewKey,
    generation: start.ticketReviewGeneration, ownerKey, policy: review.deliveryPolicy, runId, source, workId,
    agentId: work.agentId,
    startSessionId: start.ticketStartSessionId }
}

const freshReviewScan = async (tx: Prisma.TransactionClient, retry: ReviewReadRetry, target: {
  executorId: string; ownerKey: string;
}) => {
  const now = new Date()
  const executor = await tx.executor.findUnique({ where: { id: target.executorId }, select: {
    lastSeenAt: true, localMcp: true, localMcpObservedAt: true, ownerPausedAt: true, removedAt: true, status: true,
  } })
  const bridge = bridgeOf(executor?.localMcp)
  if (!executorTakesWork(executor, now)
    || !executorLocalMcpObservationIsFresh(executor?.localMcpObservedAt?.getTime(), now)
    || !bridge?.available || !executorLocalMcpObservationIsFresh(Date.parse(bridge.observedAt), now)
    || Date.parse(bridge.observedAt) <= Date.parse(retry.after)) return
  const rows = bridge.codingSessions?.filter(row => row.sessionId === retry.sessionId)
  const [row] = rows ?? []
  if (rows?.length === 1 && row?.ownerKey === target.ownerKey && row.localStartCommandId === retry.startCommandId
    && row.origin !== 'external' && row.status === 'waiting_for_input' && row.turn === 1) return bridge.observedAt
}

/** One queue claim owns one status command. A replacement worker reads its durable result. */
export const retryTicketReviewStatus = async (prisma: PrismaClient, input: {
  jobId: string; payload: unknown; encryption: EncryptionKeyRingInput; humanAuthority: HumanAuthorityAdmission;
  signal?: AbortSignal;
}) => {
  const retry = retrySchema.parse(input.payload)
  const target = await loadRetryTarget(prisma, retry)
  if (!target) return
  let original = await readExecutorCommandResult(prisma, input.encryption, retry.sourceCommandId, target.actor)
  if (!original && target.source.state === 'result_acknowledged') return
  if (!original && target.source.state !== 'unknown_outcome') {
    const expiresAt = target.source.payloadExpiresAt
    if (!expiresAt || expiresAt > new Date()) throw retryLater()
    original = await waitForExecutorCommandResult(prisma, input.encryption,
      retry.sourceCommandId, expiresAt, input.signal, target.actor)
  }
  if (!transient(original)) return
  if (!target.startSessionId) {
    // A direct success can link the work without setting the ambiguous-start pin.
    const acknowledgement = await readExecutorCommandResult(prisma, input.encryption,
      retry.startCommandId, target.actor)
    const parsed = parseCodingBridgeDocument(acknowledgement)
    if (acknowledgement?.success !== true || parsed.kind !== 'answer'
      || parsed.body.sessionId !== retry.sessionId) return
  }
  const scope = (await loadTicketWorkCodingScopes(prisma, target)).find(row => row.executorId === target.executorId
    && row.ownerKey === target.ownerKey)
  if (!scope) return

  const command = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM queue_jobs WHERE id = ${input.jobId}::uuid AND status = 'processing' FOR UPDATE`
    const job = await tx.queueJob.findUnique({ where: { id: input.jobId }, select: {
      status: true, executorCommand: { select: { id: true, payloadExpiresAt: true, toolCallId: true } },
    } })
    if (job?.status !== 'processing') return
    if (job.executorCommand) return job.executorCommand
    await lockExecutorMutation(tx, target.executorId)
    const current = await loadRetryTarget(tx, retry)
    if (!current) return
    const observedAt = await freshReviewScan(tx, retry, target)
    if (!observedAt) throw retryLater()
    const binding = await assertExecutorCommandBindingCurrent(tx, target.source.bindingId, {
      actorContext: target.actor,
    })
    const toolCall = await tx.toolCall.create({ data: {
      agentId: target.agentId, runId: target.runId, executorBindingId: target.source.bindingId,
      toolName: 'coding_session_wait', inputSummary: '',
      parentToolCallId: target.source.toolCallId, startedAt: new Date(),
    }, select: { id: true } })
    const expiresAt = new Date(Date.now() + executorCommandTtlMs('mcp.call'))
    await createExecutorCommand(tx, { actorContext: target.actor, bindingId: target.source.bindingId,
      commandId: input.jobId, encryptionSecret: input.encryption, expiresAt,
      queueJobId: input.jobId, toolCallId: toolCall.id,
      payload: { runId: target.runId, owner: binding.owner, args: {
        server: EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME,
        tool: scope.ticketQuestions ? 'session_question_status' : 'session_status',
        arguments: { sessionId: retry.sessionId, ...(scope.ticketQuestions ? { role: 'reviewer' } : {}) },
      } },
    })
    // One new probe is required for a later transport failure. Persist this before the daemon sees the command.
    await enqueueRetry(tx, input.jobId, { ...retry, sourceCommandId: input.jobId, after: observedAt })
    return { id: input.jobId, payloadExpiresAt: expiresAt, toolCallId: toolCall.id }
  }).catch((error: unknown) => {
    if (!(error instanceof ExecutorError)) throw error
  })
  if (!command?.payloadExpiresAt) return
  const result = await waitForExecutorCommandResult(prisma, input.encryption, command.id,
    command.payloadExpiresAt, input.signal, target.actor)
  const parsed = parseCodingBridgeDocument(result)
  const answered = result?.success === true && parsed.kind === 'answer' && parsed.body.sessionId === retry.sessionId
    && parsed.body.status === 'waiting_for_input' && parsed.body.turn === 1
  if (answered) await checkTicketDelivery(prisma, { ...scope, reviewer: target.policy }, retry.sessionId,
    'review_result', parsed.body, { actor: target.actor, encryption: input.encryption,
      humanAuthority: input.humanAuthority,
      recoveredRead: { bindingId: target.source.bindingId, key: target.key, generation: target.generation, turn: 1 } })
  await prisma.toolCall.updateMany({ where: { id: command.toolCallId, endedAt: null },
    data: { endedAt: new Date(), success: answered } })
}
