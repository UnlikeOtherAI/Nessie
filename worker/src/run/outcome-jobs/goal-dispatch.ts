import { Prisma, type PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { claimCheckpointForRun } from '../execute/checkpoint.js'
import { enqueueRunExecution, isThreadRunSlotBusy } from '@nessie/db'
import {
  AuthorizedActionContextSchema, GoalOwnerSchema, RunExecuteJobPayloadSchema,
  parseAgentId, parseChannelId, parseRunId, parseTaskId, parseThreadId, withActionContext,
  type RunExecuteJobPayload,
} from '@nessie/schemas'
import {
  accountGoalTurn, enqueueGoalDispatch, goalView, loadGoalAssignment,
  lockGoal, parseGoalMetadata, readGoalRow, writeGoalMetadata,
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
    if (!goal || row.goalRevision !== run.goalRevision || ['completed', 'stopped', 'done', 'cancelled'].includes(row.status)) return
    if (goal.settledRunIds.includes(run.id)) return
    const next = accountGoalTurn(goal, { runId: run.id, toolCalls: input.toolCalls,
      stateChanged: goal.cursor !== 0 && goal.revisions.at(-1)!.revision !== run.goalRevision,
      registeredWait: Boolean(goal.suspension) })
    await writeGoalMetadata(tx, owner, next, row.goalRevision)
    if (goalView(owner, row.status, next).state === 'active') await enqueueGoalDispatch(tx, {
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
  const rootJob = await prisma.queueJob.findFirst({ where: { topic: 'run.execute',
    payload: { path: ['runId'], equals: metadata.budgetRootRunId } }, orderBy: { enqueuedAt: 'desc' } })
  if (!rootJob) throw new Error('GOAL_ROOT_PAYLOAD_MISSING')
  const root = RunExecuteJobPayloadSchema.parse(rootJob.payload)
  await prisma.$transaction(async (tx) => {
    await lockGoal(tx, owner)
    const current = await readGoalRow(tx, owner)
    const goal = parseGoalMetadata(current.goalMetadata)
    if (!goal || goalView(owner, current.status, goal).state !== 'active') return
    await enqueueGoalDispatch(tx, { owner, metadata: goal, actorContext: root.actorContext,
      sourceRunId: goal.settledRunIds.at(-1) ?? goal.budgetRootRunId, wakeEventId: eventRunId })
  })
}

/** Queue/owner cursor advance is atomic with the existing run, task and queue unit. */
export const dispatchGoalContinuation = async (prisma: PrismaClient, raw: unknown): Promise<string | null> => {
  const input = Dispatch.parse(raw)
  const assignment = await loadGoalAssignment(prisma, input.actorContext, input.owner, input.revision)
  const source = await prisma.run.findUniqueOrThrow({ where: { id: input.sourceRunId } })
  const rootJob = await prisma.queueJob.findFirst({ where: { topic: 'run.execute',
    payload: { path: ['runId'], equals: assignment.budgetRootRunId } }, orderBy: { enqueuedAt: 'desc' } })
  if (!rootJob) throw new Error('GOAL_ROOT_PAYLOAD_MISSING')
  const rootPayload = RunExecuteJobPayloadSchema.parse(rootJob.payload)
  return prisma.$transaction(async (tx) => {
    await lockGoal(tx, input.owner)
    const row = await readGoalRow(tx, input.owner)
    const goal = parseGoalMetadata(row.goalMetadata)
    if (!goal || row.goalRevision !== input.revision || goal.cursor !== input.cursor
      || goalView(input.owner, row.status, goal).state !== 'active') return null
    const slot = { agentId: source.agentId, threadId: source.threadId,
      ...(source.principalUserId ? { principalUserId: source.principalUserId } : {}) }
    if (await isThreadRunSlotBusy(tx, slot)) return null
    if (await tx.runThreadPendingMessage.count({ where: { agentId: slot.agentId,
      threadId: slot.threadId, interactive: true } })) return null
    const run = await tx.run.create({ data: { agentId: source.agentId, threadId: source.threadId,
      principalUserId: source.principalUserId, continuationOfRunId: source.id,
      replyPlacement: source.replyPlacement, triggerMessageId: rootPayload.messageId,
      outcomeJobId: input.owner.kind === 'outcome_job' ? input.owner.id : null,
      goalOwnerKind: input.owner.kind, goalOwnerId: input.owner.id, goalRevision: input.revision,
      goalBudgetRootRunId: assignment.budgetRootRunId, status: 'pending' } })
    const checkpoint = await tx.runCheckpoint.findUnique({ where: { runId: source.id },
      select: { id: true, consumedByRunId: true } })
    if (checkpoint && !checkpoint.consumedByRunId
      && !await claimCheckpointForRun(tx, { checkpointId: checkpoint.id, runId: run.id })) {
      throw new Error('CHECKPOINT_ALREADY_CONSUMED')
    }
    const task = await tx.task.create({ data: { organizationId: row.organizationId,
      agentId: source.agentId, runId: run.id, status: 'inbox', purpose: 'Continue the explicit goal' } })
    const thread = await tx.thread.findUniqueOrThrow({ where: { id: source.threadId }, select: { channelId: true } })
    await enqueueRunExecution(tx, { agentId: parseAgentId(source.agentId),
      runId: parseRunId(run.id), taskId: parseTaskId(task.id), threadId: parseThreadId(source.threadId),
      messageId: rootPayload.messageId, interactive: false,
      ...(source.principalUserId ? { principalUserId: source.principalUserId } : {}),
      ...(rootPayload.creditBudgetIntent ? { creditBudgetIntent: rootPayload.creditBudgetIntent } : {}),
      actorContext: withActionContext(rootPayload.actorContext, { agentId: parseAgentId(source.agentId),
        channelId: parseChannelId(thread.channelId), taskId: parseTaskId(task.id), threadId: parseThreadId(source.threadId) }),
    }, `goal:${input.owner.kind}:${input.owner.id}:${input.revision}:${input.cursor}`)
    goal.cursor += 1
    await writeGoalMetadata(tx, input.owner, goal, row.goalRevision)
    return run.id
  })
}
