import { closeTicketWorkSessionsInTransaction, syncTicketWorkClock } from '@nessie/executor-manage'
import type { Prisma, PrismaClient } from '@prisma/client'
import {
  CreateGoalSchema, UpdateGoalSchema, GoalOwnerSchema, type AuthorizedActionContext, type GoalMetadata,
  type GoalOwner, type GoalView, type GoalEvidenceSchema,
} from '@nessie/schemas'
import type { z } from 'zod'
import { createOutcomeJob, OutcomeJobError } from './outcome-job-authority.js'
import { captureGoalAdmission, admitGoalRevision, loadGoalAssignment, requireGoalOwner } from './goal-assignment.js'
import { completionProblems, goalView, parseGoalMetadata } from './goal-policy.js'
import { goalBudgetBlocker, initialGoalBudget } from './goal-budget.js'
import { enqueueGoalDispatch } from './goal-dispatch-events.js'
import { stopOutcomeJob } from './outcome-job-lifecycle.js'

export const lockGoal = (tx: Prisma.TransactionClient, owner: GoalOwner) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`goal:${owner.kind}:${owner.id}`}, 0))`
export const readGoalRow = (tx: Prisma.TransactionClient, owner: GoalOwner) => owner.kind === 'outcome_job'
  ? tx.outcomeJob.findUniqueOrThrow({ where: { id: owner.id } })
  : tx.agentTicketWork.findUniqueOrThrow({ where: { id: owner.id } })
export const writeGoalMetadata = (tx: Prisma.TransactionClient, owner: GoalOwner, metadata: GoalMetadata,
  revision: number, status?: string) => {
  const data = { goalMetadata: metadata as Prisma.InputJsonValue, goalRevision: revision,
    ...(status ? { status } : {}) }
  return owner.kind === 'outcome_job' ? tx.outcomeJob.update({ where: { id: owner.id }, data })
    : tx.agentTicketWork.update({ where: { id: owner.id }, data })
}

export const getGoal = async (prisma: PrismaClient, context: AuthorizedActionContext, owner: GoalOwner): Promise<GoalView> => {
  const { row } = await requireGoalOwner(prisma, context, owner)
  const metadata = parseGoalMetadata(row.goalMetadata)
  if (!metadata) throw new OutcomeJobError('GOAL_NOT_FOUND', 'This work has no explicit goal', 404)
  let view = goalView(owner, row.status, metadata)
  if (view.state === 'active') {
    const root = await prisma.run.findUnique({ where: { id: metadata.budgetRootRunId }, select: { goalBudgetState: true } })
    const blocker = root?.goalBudgetState ? goalBudgetBlocker(root.goalBudgetState) : 'The goal budget root is unavailable'
    if (blocker) view = { ...view, state: 'budget_limited', blocker, canResume: false }
  }
  try { await loadGoalAssignment(prisma, context, owner) } catch (error) {
    if (!(error instanceof OutcomeJobError) || !['GOAL_SOURCE_REVOKED', 'GOAL_ASSIGNMENT_CORRUPT'].includes(error.code)) throw error
    return { ...view, objective: 'Goal assignment unavailable', criteria: [], blocker: error.message }
  }
  return view
}

export const createConversationGoal = async (prisma: PrismaClient, context: AuthorizedActionContext,
  raw: z.infer<typeof CreateGoalSchema>): Promise<GoalView> => {
  const input = CreateGoalSchema.parse(raw)
  const source = await prisma.run.findUniqueOrThrow({ where: { id: input.sourceRunId },
    select: { agentId: true, threadId: true, outcomeJobId: true, goalOwnerId: true, goalOwnerKind: true } })
  if (source.goalOwnerId && source.goalOwnerKind) return getGoal(prisma, context,
    GoalOwnerSchema.parse({ kind: source.goalOwnerKind, id: source.goalOwnerId }))
  if (await prisma.agentTicketWork.findFirst({ where: { threadId: source.threadId }, select: { id: true } })) {
    throw new OutcomeJobError('GOAL_TICKET_OWNER_REQUIRED', 'Use Run as goal on the ticket; its existing work remains the owner', 409)
  }
  const admissionPayload = await captureGoalAdmission(prisma, input.sourceRunId)
  const revision = await admitGoalRevision(prisma, context, {
    sourceRunId: input.sourceRunId, threadId: source.threadId, agentId: source.agentId, revision: 1, spec: input.spec,
  })
  if (input.replaceOwnerId) await stopOutcomeJob(prisma, context, input.replaceOwnerId)
  const job = await createOutcomeJob(prisma, context, {
    title: input.spec.objective.slice(0, 160), outcome: input.spec.objective,
    originThreadId: source.threadId, rootRunId: input.sourceRunId, leadAgentId: source.agentId,
  })
  const owner: GoalOwner = { kind: 'outcome_job', id: job.id }
  await prisma.$transaction(async (tx) => {
    await lockGoal(tx, owner)
    const current = await readGoalRow(tx, owner)
    if (current.goalMetadata) return
    if (['completed', 'stopped'].includes(current.status)) throw new OutcomeJobError('GOAL_CLOSED', 'Start a new goal in a new turn', 409)
    const metadata: GoalMetadata = { admissionPayload, revisions: [revision], suspension: null, pausedAt: null,
      cursor: 0, noProgressTurns: 0, settledRunIds: [], evidence: [], budgetRootRunId: input.sourceRunId }
    await writeGoalMetadata(tx, owner, metadata, 1, 'working')
    await tx.run.update({ where: { id: input.sourceRunId }, data: { goalOwnerKind: owner.kind,
      goalOwnerId: owner.id, goalRevision: 1, goalBudgetRootRunId: input.sourceRunId,
      goalBudgetState: initialGoalBudget(input.limits) as Prisma.InputJsonValue } })
  })
  return getGoal(prisma, context, owner)
}

const validateEvidence = async (tx: Prisma.TransactionClient, owner: GoalOwner,
  threadId: string, revision: number, evidence: z.infer<typeof GoalEvidenceSchema>[]) => {
  for (const item of evidence) {
    const ref = item.evidence
    const valid = ref.kind === 'answer' ? await tx.message.findFirst({ where: {
      id: ref.messageId, threadId, deletedAt: null, role: 'assistant', content: { not: '' },
      AND: [{ metadata: { path: ['goalOwnerId'], equals: owner.id } },
        { metadata: { path: ['goalOwnerKind'], equals: owner.kind } },
        { metadata: { path: ['goalRevision'], equals: revision } }],
    }, select: { id: true } }) : ref.kind === 'artifact' && owner.kind === 'outcome_job'
      ? await tx.outcomeJobArtifact.findFirst({ where: { id: ref.artifactId, outcomeJobId: owner.id,
          verifiedAt: { not: null }, producedByRun: { goalOwnerKind: owner.kind,
            goalOwnerId: owner.id, goalRevision: revision } }, select: { id: true } })
      : ref.kind === 'receipt' ? await tx.toolCall.findFirst({ where: { id: ref.toolCallId,
          runId: ref.runId, success: true, endedAt: { not: null },
          run: { goalOwnerKind: owner.kind, goalOwnerId: owner.id, goalRevision: revision } }, select: { id: true } }) : null
    if (!valid) throw new OutcomeJobError('GOAL_EVIDENCE_INVALID', 'The criterion evidence is unavailable or unverified', 409)
  }
}

export const updateGoal = async (prisma: PrismaClient, context: AuthorizedActionContext, owner: GoalOwner,
  raw: z.infer<typeof UpdateGoalSchema>, mode: 'user' | 'model' = 'user', executingRunId?: string): Promise<GoalView> => {
  const input = UpdateGoalSchema.parse(raw)
  const { row, threadId, agentId } = await requireGoalOwner(prisma, context, owner, true)
  if (mode === 'model' && !['complete', 'blocked', 'waiting'].includes(input.action)) {
    throw new OutcomeJobError('GOAL_USER_CONTROL_REQUIRED', 'Only the person can change goal scope or resume spending', 403)
  }
  if (input.action === 'resume' || input.action === 'complete') await loadGoalAssignment(prisma, context, owner, input.revision)
  const amendment = input.action === 'amend' && input.spec && input.sourceRunId
    ? await admitGoalRevision(prisma, context, { sourceRunId: input.sourceRunId,
        threadId, agentId, revision: input.revision + 1, spec: input.spec }) : null
  await prisma.$transaction(async (tx) => {
    await lockGoal(tx, owner)
    const current = await readGoalRow(tx, owner)
    const goal = parseGoalMetadata(current.goalMetadata)
    if (!goal || current.goalRevision !== input.revision) throw new OutcomeJobError('GOAL_REVISION_CHANGED', 'Goal revision changed', 409)
    const view = goalView(owner, current.status, goal)
    if (['complete', 'cancelled'].includes(view.state)) throw new OutcomeJobError('GOAL_CLOSED', 'The goal is closed', 409)
    let status = current.status
    if (input.action === 'pause') {
      goal.suspension = { reason: 'user_pause', detail: 'Paused by the person' }; goal.pausedAt = new Date().toISOString()
    } else if (input.action === 'resume') {
      if (view.state === 'active') return // Double Resume is an idempotent control.
      if (!view.canResume) throw new OutcomeJobError('GOAL_NOT_RESUMABLE', 'This goal cannot resume', 409)
      goal.suspension = null; goal.pausedAt = null; goal.noProgressTurns = 0
    } else if (input.action === 'amend') {
      if (!amendment) throw new OutcomeJobError('GOAL_AMENDMENT_REQUIRED', 'An authorized specification and source turn are required', 400)
      goal.revisions.push(amendment); goal.evidence = []; goal.noProgressTurns = 0
    } else if (input.action === 'stop') status = owner.kind === 'outcome_job' ? 'stopped' : 'cancelled'
    else if (input.action === 'blocked' || input.action === 'waiting') {
      if (goal.suspension?.reason === 'user_pause') throw new OutcomeJobError('GOAL_USER_PAUSED', 'A model cannot overwrite user pause', 409)
      if (!input.suspension || input.action === 'waiting' && !input.suspension.dependencyId) {
        throw new OutcomeJobError('GOAL_WAIT_REQUIRED', 'Name the precise blocker or durable awaited dependency', 400)
      }
      if (mode === 'model' && ['user_pause', 'budget'].includes(input.suspension.reason)) {
        throw new OutcomeJobError('GOAL_USER_CONTROL_REQUIRED', 'This suspension belongs to a user control or the budget authority', 403)
      }
      goal.suspension = input.suspension
    } else if (input.action === 'complete') {
      await validateEvidence(tx, owner, threadId, input.revision, input.evidence ?? [])
      goal.evidence = input.evidence ?? []
      if (goal.evidence.some((e) => !goal.revisions.at(-1)!.spec.criteria.some((c) => c.id === e.criterionId))) {
        throw new OutcomeJobError('GOAL_CRITERION_UNKNOWN', 'Evidence names an unknown criterion', 400)
      }
      const unresolvedRuns = await tx.run.count({ where: { goalOwnerKind: owner.kind, goalOwnerId: owner.id,
        status: { in: ['waiting_input', 'waiting_approval', 'pending', 'running'] },
        ...(executingRunId ? { id: { not: executingRunId } } : {})  } })
      const blocks = owner.kind === 'outcome_job' ? await tx.outcomeJobAccessBlock.count({ where: {
        outcomeJobId: owner.id, status: { in: ['waiting', 'ready', 'resuming'] },
      } }) : 0
      const problems = completionProblems(goal, unresolvedRuns + blocks)
      if (problems.length) throw new OutcomeJobError('GOAL_CRITERIA_UNMET', problems.join('; '), 409)
      status = owner.kind === 'outcome_job' ? 'completed' : 'done'
    }
    if (input.action === 'resume' || input.action === 'amend') goal.cursor += 1
    await writeGoalMetadata(tx, owner, goal, goal.revisions.at(-1)!.revision, status)
    if (input.action === 'resume' || input.action === 'amend') await enqueueGoalDispatch(tx, {
      owner, metadata: goal, actorContext: context, sourceRunId: goal.settledRunIds.at(-1) ?? goal.budgetRootRunId,
    })
    if (owner.kind === 'ticket_work' && input.action === 'stop') {
      const work = await tx.agentTicketWork.findUniqueOrThrow({ where: { id: owner.id } })
      await closeTicketWorkSessionsInTransaction(tx, [work], 'person', context.actor.actorId)
      await syncTicketWorkClock(tx, owner.id, new Date())
      await tx.agentTicketWork.update({ where: { id: owner.id }, data: { endedAt: new Date(), endedReason: 'goal_stopped',
        endedBy: context.actor.actorId, queuePosition: null } })
      await tx.agentReminder.updateMany({ where: { workId: owner.id, status: 'pending' },
        data: { status: 'cancelled', cancelledReason: 'work_ended' } })
    }
    if (input.action === 'stop' || input.action === 'pause') {
      const now = new Date()
      await tx.run.updateMany({ where: { goalOwnerKind: owner.kind, goalOwnerId: owner.id,
        status: 'running' }, data: input.action === 'pause'
        ? { pauseRequestedAt: now, pauseRequestedByUserId: context.actor.actorId }
        : { cancelRequestedAt: now, cancelRequestedByUserId: context.actor.actorId } })
      const pending = await tx.run.findMany({ where: { goalOwnerKind: owner.kind, goalOwnerId: owner.id,
        status: 'pending' }, select: { id: true } })
      await tx.run.updateMany({ where: { id: { in: pending.map((r) => r.id) } }, data: {
        status: 'cancelled', cancelRequestedAt: now, finishedAt: now } })
      await tx.task.updateMany({ where: { runId: { in: pending.map((r) => r.id) } }, data: { status: 'cancelled' } })
    }
  })
  if (input.action === 'stop' && owner.kind === 'outcome_job') await stopOutcomeJob(prisma, context, row.id)
  return getGoal(prisma, context, owner)
}
