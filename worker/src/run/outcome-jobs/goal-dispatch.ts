import { Prisma, type PrismaClient } from '@prisma/client'
import { z } from 'zod'
import type { StoredContextView } from '../execute/context-state-store.js'
import { prepareCheckpointEvidence } from '../../checkpoint-admission.js'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import { enqueueRunExecution, isThreadRunSlotBusy } from '@nessie/db'
import {
  CLIENTS_MESSAGE_PREPARE_TOOL_ID, CLIENTS_MESSAGE_REVISE_TOOL_ID,
  AuthorizedActionContextSchema, GoalOwnerSchema, RunExecuteJobPayloadSchema,
  parseAgentId, parseChannelId, parseRunId, parseTaskId, parseThreadId, withActionContext,
  type RunExecuteJobPayload,
} from '@nessie/schemas'
import {
  accountGoalTurn, claimCheckpointForRun, enqueueGoalDispatch, goalView, inheritRunContextFields, loadGoalAssignment,
  goalHasPendingHelpers, lockGoal, parseGoalMetadata, readGoalRow, requireGoalOwner, writeGoalMetadata,
} from '@nessie/team-admin'

const Dispatch = z.object({ owner: GoalOwnerSchema, revision: z.number().int().positive(),
  cursor: z.number().int().nonnegative(), actorContext: AuthorizedActionContextSchema,
  sourceRunId: z.string().uuid() }).strict()

/** A completion event wakes work; this never calls a model to decide whether to wake. */
export const settleGoalTurn = async (prisma: PrismaClient, payload: RunExecuteJobPayload,
  input: { toolCalls: number }): Promise<void> => {
  const run = await prisma.run.findUniqueOrThrow({ where: { id: payload.runId } })
  if (!run.goalOwnerId || !run.goalOwnerKind || !run.goalRevision) {
    await wakeGoalAfterConversationTurn(prisma, run.threadId, run.id)
    return
  }
  const owner = GoalOwnerSchema.parse({ kind: run.goalOwnerKind, id: run.goalOwnerId })
  await prisma.$transaction(async (tx) => {
    await lockGoal(tx, owner)
    const row = await readGoalRow(tx, owner)
    const goal = parseGoalMetadata(row.goalMetadata)
    if (!goal || row.goalRevision !== run.goalRevision || ['completed', 'stopped', 'done',
      'cancelled'].includes(row.status)) return
    if (goal.settledRunIds.includes(run.id)) return
    const awaitingHelpers = await goalHasPendingHelpers(tx, goal.budgetRootRunId)
    // An Outbox retry can succeed while adding nothing. Only its own durable
    // write receipts count, never a predecessor's log or loading the tool.
    const writes = [CLIENTS_MESSAGE_PREPARE_TOOL_ID, CLIENTS_MESSAGE_REVISE_TOOL_ID]
    const successful = input.toolCalls > 0 && await tx.toolCall.findFirst({
      where: { runId: run.id, success: true, toolName: { notIn: [...writes, 'tool_catalog'] } }, select: { id: true },
    })
    const view = run.contextView as unknown as StoredContextView | null
    const changed = view?.work?.receipts.some(receipt => receipt.runId === run.id
      && (receipt.kind === 'created' || receipt.kind === 'changed')
      && writes.some(tool => tool === receipt.tool)) ?? false
    const next = accountGoalTurn(goal, { runId: run.id, toolCalls: successful ? 1 : 0,
      stateChanged: changed,
      registeredWait: Boolean(goal.suspension) || awaitingHelpers })
    await writeGoalMetadata(tx, owner, next, row.goalRevision)
    if (!awaitingHelpers && goalView(owner, row.status, next).state === 'active') await enqueueGoalDispatch(tx, {
      owner, metadata: next, actorContext: payload.actorContext, sourceRunId: run.id,
    })
  })
}

/** A human question owns its ordinary turn; completion then wakes the existing assignment. */
const wakeGoalAfterConversationTurn = async (prisma: PrismaClient, threadId: string, eventRunId: string) => {
  const outcome = await prisma.outcomeJob.findFirst({ where: { originThreadId: threadId,
    goalMetadata: { not: Prisma.DbNull }, status: { notIn: ['completed', 'stopped'] } } })
  const ticket = outcome ? null : await prisma.agentTicketWork.findFirst({ where: { threadId,
    goalMetadata: { not: Prisma.DbNull }, status: { notIn: ['done', 'cancelled'] } } })
  const row = outcome ?? ticket
  if (!row) return
  const owner = GoalOwnerSchema.parse({ kind: outcome ? 'outcome_job' : 'ticket_work', id: row.id })
  const metadata = parseGoalMetadata(row.goalMetadata)
  if (!metadata || goalView(owner, row.status, metadata).state !== 'active') return
  const root = RunExecuteJobPayloadSchema.parse(metadata.admissionPayload)
  await prisma.$transaction(async (tx) => {
    await lockGoal(tx, owner)
    const current = await readGoalRow(tx, owner)
    const goal = parseGoalMetadata(current.goalMetadata)
    if (!goal || goalView(owner, current.status, goal).state !== 'active') return
    if (await goalHasPendingHelpers(tx, goal.budgetRootRunId)) return
    await enqueueGoalDispatch(tx, { owner, metadata: goal, actorContext: root.actorContext,
      sourceRunId: goal.settledRunIds.at(-1) ?? goal.budgetRootRunId, wakeEventId: eventRunId })
  })
}

/** Queue/owner cursor advance is atomic with the existing run, task and queue unit. */
export const dispatchGoalContinuation = async (prisma: PrismaClient, raw: unknown,
  admission?: HumanAuthorityAdmission): Promise<string | null> => {
  const input = Dispatch.parse(raw)
  const { row: rootRow } = await requireGoalOwner(prisma, input.actorContext, input.owner)
  const current = parseGoalMetadata(rootRow.goalMetadata)
  if (!current || rootRow.goalRevision !== input.revision || current.cursor !== input.cursor
    || goalView(input.owner, rootRow.status, current).state !== 'active') return null
  const assignment = await loadGoalAssignment(prisma, input.actorContext, input.owner, input.revision)
  if (input.sourceRunId !== (current.settledRunIds.at(-1) ?? current.budgetRootRunId)) return null
  const source = await prisma.run.findUniqueOrThrow({ where: { id: input.sourceRunId } })
  const rootPayload = RunExecuteJobPayloadSchema.parse(parseGoalMetadata(rootRow.goalMetadata)?.admissionPayload)
  if (source.agentId !== rootPayload.agentId || source.threadId !== rootPayload.threadId
    || source.principalUserId !== (rootPayload.principalUserId ?? null)) return null
  const verify = await prepareCheckpointEvidence(prisma, admission)(source.id, rootPayload.actorContext)
  return prisma.$transaction(async (tx) => {
    await lockGoal(tx, input.owner)
    const row = await readGoalRow(tx, input.owner)
    const goal = parseGoalMetadata(row.goalMetadata)
    if (!goal || row.goalRevision !== input.revision || goal.cursor !== input.cursor
      || goalView(input.owner, row.status, goal).state !== 'active') return null
    if (input.sourceRunId !== (goal.settledRunIds.at(-1) ?? goal.budgetRootRunId)) return null
    if (await goalHasPendingHelpers(tx, goal.budgetRootRunId)) return null
    const checkpoint = await tx.runCheckpoint.findUnique({ where: { runId: source.id },
      select: { id: true, consumedByRunId: true, reason: true, sources: true } })
    if (checkpoint?.consumedByRunId) return null
    if (await tx.run.findFirst({ where: { continuationOfRunId: source.id }, select: { id: true } })) return null
    const slot = { agentId: source.agentId, threadId: source.threadId,
      ...(source.principalUserId ? { principalUserId: source.principalUserId } : {}) }
    if (await isThreadRunSlotBusy(tx, slot)) throw new Error('GOAL_THREAD_BUSY')
    if (await tx.runThreadPendingMessage.count({ where: { agentId: slot.agentId,
      threadId: slot.threadId, interactive: true } })) throw new Error('GOAL_HUMAN_TURN_PENDING')
    const run = await tx.run.create({ data: { ...inheritRunContextFields(source, source.id),
      agentId: source.agentId, threadId: source.threadId,
      principalUserId: source.principalUserId, continuationOfRunId: source.id,
      replyPlacement: source.replyPlacement, triggerMessageId: rootPayload.messageId,
      outcomeJobId: input.owner.kind === 'outcome_job' ? input.owner.id : null,
      goalOwnerKind: input.owner.kind, goalOwnerId: input.owner.id, goalRevision: input.revision,
      goalBudgetRootRunId: assignment.budgetRootRunId, status: 'pending' } })
    const task = await tx.task.create({ data: { organizationId: row.organizationId,
      agentId: source.agentId, runId: run.id, status: 'inbox', purpose: 'Continue the explicit goal' } })
    const thread = await tx.thread.findUniqueOrThrow({ where: { id: source.threadId }, select: { channelId: true } })
    const actorContext = withActionContext(rootPayload.actorContext, { agentId: parseAgentId(source.agentId),
      channelId: parseChannelId(thread.channelId), taskId: parseTaskId(task.id),
      threadId: parseThreadId(source.threadId) })
    if (checkpoint && !await claimCheckpointForRun(tx, checkpoint, run.id,
      receipts => verify(tx, receipts, actorContext))) {
      throw new Error('CHECKPOINT_ALREADY_CONSUMED')
    }
    await enqueueRunExecution(tx, { agentId: parseAgentId(source.agentId),
      runId: parseRunId(run.id), taskId: parseTaskId(task.id), threadId: parseThreadId(source.threadId),
      messageId: rootPayload.messageId, interactive: false,
      ...(source.principalUserId ? { principalUserId: source.principalUserId } : {}),
      ...(rootPayload.creditBudgetIntent ? { creditBudgetIntent: rootPayload.creditBudgetIntent } : {}),
      actorContext,
    }, `goal:${input.owner.kind}:${input.owner.id}:${input.revision}:${input.cursor}`)
    goal.cursor += 1
    await writeGoalMetadata(tx, input.owner, goal, row.goalRevision)
    return run.id
  })
}
