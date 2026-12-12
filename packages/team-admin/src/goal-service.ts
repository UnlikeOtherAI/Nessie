import { specialistHumanEntitlements } from './specialist-human-authority.js'
import { parseOutcomeJobArtifacts } from '@nessie/db'
import { closeTicketWorkSessionsInTransaction, endTicketWork } from '@nessie/executor-manage'
import { canUserReadRunDerivedRecord, canUserReadDisclosureBasis } from '@nessie/runtime'
import type { Prisma, PrismaClient } from '@prisma/client'
import {
  CreateGoalSchema, UpdateGoalSchema, GoalOwnerSchema, type AuthorizedActionContext, type GoalMetadata,
  type GoalOwner, type GoalView, type GoalEvidenceSchema,
} from '@nessie/schemas'
import { z } from 'zod'
import { createOutcomeJob, OutcomeJobError } from './outcome-job-authority.js'
import { captureGoalAdmission, admitGoalRevision, loadGoalAssignment, requireGoalOwner } from './goal-assignment.js'
import { completionProblems, goalView, parseGoalMetadata } from './goal-policy.js'
import { admitInitialGoalBudget } from './goal-budget.js'
import { enqueueGoalDispatch } from './goal-dispatch-events.js'
import { cancelAgentDelegations } from './agent-delegation-cancel.js'
import { stopOutcomeJob } from './outcome-job-lifecycle.js'
import { resumeGoalPausedHelpers, type PrepareCheckpointEvidence } from './run-resume-core.js'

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

/** Undelivered terminal outcomes still belong to the canonical helper fan-in. */
export const goalHasPendingHelpers = async (tx: Prisma.TransactionClient, rootRunId: string): Promise<boolean> =>
  Boolean(await tx.agentDelegation.count({ where: { deliveredAt: null, OR: [
    { rootRunId }, { parentRun: { goalBudgetRootRunId: rootRunId } }],
  } }))

export const getGoal = async (prisma: PrismaClient, context: AuthorizedActionContext,
  owner: GoalOwner): Promise<GoalView> => {
  const { row } = await requireGoalOwner(prisma, context, owner)
  const metadata = parseGoalMetadata(row.goalMetadata)
  if (!metadata) throw new OutcomeJobError('GOAL_NOT_FOUND', 'This work has no explicit goal', 404)
  let view = goalView(owner, row.status, metadata)
  if (!['complete', 'cancelled'].includes(view.state)) {
    const root = await prisma.run.findUnique({ where: { id: metadata.budgetRootRunId },
      select: { goalBudgetState: true } })
    // Recorded usage is metering only; a goal is held here only when its accounting root is gone.
    if (!root?.goalBudgetState) view = { ...view, state: view.state === 'paused' ? 'paused' : 'budget_limited',
      blocker: 'The goal budget root is unavailable', canResume: false }
  }
  if (view.state === 'active' && await goalHasPendingHelpers(prisma, metadata.budgetRootRunId)) {
    view = { ...view, state: 'waiting', blocker: 'Waiting for delegated results', canResume: false }
  }
  try { await loadGoalAssignment(prisma, context, owner) } catch (error) {
    if (!(error instanceof OutcomeJobError) || !['GOAL_SOURCE_REVOKED',
      'GOAL_ASSIGNMENT_CORRUPT'].includes(error.code)) throw error
    return { ...view, objective: 'Goal assignment unavailable', criteria: [], blocker: error.message }
  }
  return view
}

export const createConversationGoal = async (prisma: PrismaClient, context: AuthorizedActionContext,
  raw: z.infer<typeof CreateGoalSchema>): Promise<GoalView> => {
  const input = CreateGoalSchema.parse(raw)
  const source = await prisma.run.findUniqueOrThrow({ where: { id: input.sourceRunId },
    select: { agentId: true, threadId: true, outcomeJobId: true, goalOwnerId: true,
      goalOwnerKind: true, goalBudgetState: true } })
  if (source.goalOwnerId && source.goalOwnerKind) return getGoal(prisma, context,
    GoalOwnerSchema.parse({ kind: source.goalOwnerKind, id: source.goalOwnerId }))
  if (await prisma.agentTicketWork.findFirst({ where: { threadId: source.threadId }, select: { id: true } })) {
    throw new OutcomeJobError('GOAL_TICKET_OWNER_REQUIRED',
      'Use Run as goal on the ticket; its existing work remains the owner', 409)
  }
  if (!source.goalBudgetState) throw new OutcomeJobError('GOAL_ADMISSION_UNAVAILABLE',
    'The existing root requires authoritative usage admission before creating a goal', 409)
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
    await requireGoalOwner(tx as PrismaClient, context, owner, true)
    await lockGoal(tx, owner)
    const current = await readGoalRow(tx, owner)
    if (current.goalMetadata) return
    if (['completed', 'stopped'].includes(current.status)) throw new OutcomeJobError('GOAL_CLOSED',
      'Start a new goal in a new turn', 409)
    const metadata: GoalMetadata = { admissionPayload, revisions: [revision], suspension: null, pausedAt: null,
      cursor: 0, noProgressTurns: 0, settledRunIds: [], evidence: [], budgetRootRunId: input.sourceRunId }
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`root-budget:${input.sourceRunId}`}, 0))`
    const admittedRoot = await tx.run.findUniqueOrThrow({ where: { id: input.sourceRunId } })
    await writeGoalMetadata(tx, owner, metadata, 1, 'working')
    await tx.run.update({ where: { id: input.sourceRunId }, data: { goalOwnerKind: owner.kind,
      goalOwnerId: owner.id, goalRevision: 1, goalBudgetRootRunId: input.sourceRunId,
      goalBudgetState: admitInitialGoalBudget(admittedRoot.goalBudgetState, input.limits) as Prisma.InputJsonValue } })
  })
  return getGoal(prisma, context, owner)
}

const validateEvidence = async (tx: Prisma.TransactionClient, owner: GoalOwner,
  threadId: string, revision: number, context: AuthorizedActionContext,
    evidence: z.infer<typeof GoalEvidenceSchema>[]) => {
  const liveEntitlements = context.actor.actorType === 'user'
    ? await specialistHumanEntitlements(tx, context) : undefined
  for (const item of evidence) {
    const ref = item.evidence
    const valid = ref.kind === 'answer' ? await tx.message.findFirst({ where: {
      id: ref.messageId, threadId, deletedAt: null, role: 'assistant', content: { not: '' },
      AND: [{ metadata: { path: ['goalOwnerId'], equals: owner.id } },
        { metadata: { path: ['goalOwnerKind'], equals: owner.kind } },
        { metadata: { path: ['goalRevision'], equals: revision } }],
    }, select: { id: true, metadata: true } }) : ref.kind === 'artifact' && owner.kind === 'outcome_job'
      ? await (async () => {
          const jobRow = await tx.outcomeJob.findUnique({ where: { id: owner.id }, select: { artifacts: true } })
          const artifact = jobRow
            ? parseOutcomeJobArtifacts(jobRow.artifacts).find(
              (entry) => entry.id === ref.artifactId && entry.verifiedAt !== null && entry.producedByRunId !== null,
            )
            : null
          if (!artifact?.producedByRunId) return null
          const runMatch = await tx.run.findFirst({
            where: {
              id: artifact.producedByRunId,
              goalOwnerKind: owner.kind,
              goalOwnerId: owner.id,
              goalRevision: revision,
            },
            select: { id: true },
          })
          return runMatch
            ? { id: artifact.id, producedByRunId: artifact.producedByRunId, disclosureBasis: artifact.disclosureBasis }
            : null
        })()
      : ref.kind === 'receipt' ? await tx.toolCall.findFirst({ where: { id: ref.toolCallId,
          runId: ref.runId, success: true, endedAt: { not: null },
          run: { goalOwnerKind: owner.kind, goalOwnerId: owner.id, goalRevision: revision } },
            select: { id: true, runId: true } }) : null
    if (valid && context.actor.actorType === 'user') {
      const producer = 'runId' in valid ? valid.runId : 'producedByRunId' in valid ? valid.producedByRunId
        : z.string().uuid().optional().parse((valid.metadata as Record<string, unknown> | null)?.runId)
      if (!producer || !await canUserReadRunDerivedRecord(tx, { runId: producer,
        organizationId: context.tenant.organizationId, userId: context.actor.actorId,
        uoaIdentity: context.actionContext.uoaIdentity, liveEntitlements })) {
        throw new OutcomeJobError('GOAL_EVIDENCE_REVOKED', 'Criterion evidence source access was revoked', 403)
      }
      if ('disclosureBasis' in valid) {
        const basis = z.array(z.object({ scopeType: z.string(), scopeId: z.string() })).parse(valid.disclosureBasis)
        const thread = await tx.thread.findUniqueOrThrow({ where: { id: threadId }, select: { channelId: true } })
        if (basis.length && !await canUserReadDisclosureBasis(tx, { basis, channelId: thread.channelId,
          agentId: null, messageId: null,
          organizationId: context.tenant.organizationId, userId: context.actor.actorId,
          uoaIdentity: context.actionContext.uoaIdentity, liveEntitlements })) {
          throw new OutcomeJobError('GOAL_EVIDENCE_REVOKED', 'Criterion artifact disclosure was revoked', 403)
        }
      }
    }
    if (!valid) throw new OutcomeJobError('GOAL_EVIDENCE_INVALID',
      'The criterion evidence is unavailable or unverified', 409)
  }
}

export const updateGoal = async (prisma: PrismaClient, context: AuthorizedActionContext, owner: GoalOwner,
  raw: z.infer<typeof UpdateGoalSchema>, mode: 'user' | 'model' = 'user',
    executingRunId?: string, prepareEvidence?: PrepareCheckpointEvidence): Promise<GoalView> => {
  const input = UpdateGoalSchema.parse(raw)
  if (mode === 'user' && context.actor.actorType !== 'user') {
    throw new OutcomeJobError('GOAL_USER_CONTROL_REQUIRED', 'A person authorizes goal controls', 403)
  }
  const { row, threadId, agentId } = await requireGoalOwner(prisma, context, owner, true)
  if (mode === 'model' && !['complete', 'blocked', 'waiting'].includes(input.action)) {
    throw new OutcomeJobError('GOAL_USER_CONTROL_REQUIRED',
      'Only the person can change goal scope or resume spending', 403)
  }
  if (input.action === 'resume' || input.action === 'complete') await loadGoalAssignment(prisma, context,
    owner, input.revision)
  const amendment = input.action === 'amend' && input.spec && input.sourceRunId
    ? await admitGoalRevision(prisma, context, { sourceRunId: input.sourceRunId,
        threadId, agentId, revision: input.revision + 1, spec: input.spec }) : null
  if (amendment && owner.kind === 'ticket_work' && 'taskId' in row && row.taskId) {
    const task = await prisma.task.findUniqueOrThrow({ where: { id: row.taskId }, select: { updatedAt: true } })
    amendment.sourceLineage.sourceTaskId = row.taskId
    amendment.sourceLineage.sourceTaskRevision = task.updatedAt.toISOString()
  }
  await prisma.$transaction(async (tx) => {
    await requireGoalOwner(tx as PrismaClient, context, owner, true)
    await lockGoal(tx, owner)
    const current = await readGoalRow(tx, owner)
    const goal = parseGoalMetadata(current.goalMetadata)
    if (!goal || current.goalRevision !== input.revision) {
      throw new OutcomeJobError('GOAL_REVISION_CHANGED', 'Goal revision changed', 409)
    }
    const view = goalView(owner, current.status, goal)
    if (['complete', 'cancelled'].includes(view.state)) throw new OutcomeJobError('GOAL_CLOSED',
      'The goal is closed', 409)
    if (mode === 'model' && goal.suspension?.reason === 'user_pause') {
      throw new OutcomeJobError('GOAL_USER_PAUSED', 'A model cannot overwrite user pause', 409)
    }
    let status = current.status
    if (input.action === 'pause') {
      goal.suspension = { reason: 'user_pause',
        detail: 'Paused by the person' }; goal.pausedAt = new Date().toISOString()
    } else if (input.action === 'resume') {
      if (view.state === 'active') return // Double Resume is an idempotent control.
      if (!view.canResume) throw new OutcomeJobError('GOAL_NOT_RESUMABLE', 'This goal cannot resume', 409)
      goal.suspension = null; goal.pausedAt = null; goal.noProgressTurns = 0
    } else if (input.action === 'amend') {
      if (!amendment) throw new OutcomeJobError('GOAL_AMENDMENT_REQUIRED',
        'An authorized specification and source turn are required', 400)
      goal.revisions.push(amendment); goal.evidence = []; goal.noProgressTurns = 0
      await cancelAgentDelegations(tx, { organizationId: current.organizationId,
        goalBudgetRootRunId: goal.budgetRootRunId, cancelledByUserId: context.actor.actorId })
      if (goal.suspension?.reason === 'helper') goal.suspension = null
    } else if (input.action === 'stop') {
      status = owner.kind === 'outcome_job' ? 'stopped' : 'cancelled'
      await cancelAgentDelegations(tx, { organizationId: current.organizationId,
        goalBudgetRootRunId: goal.budgetRootRunId, cancelledByUserId: context.actor.actorId })
    }
    else if (input.action === 'blocked' || input.action === 'waiting') {
      if (!input.suspension || input.action === 'waiting' && !input.suspension.dependencyId) {
        throw new OutcomeJobError('GOAL_WAIT_REQUIRED', 'Name the precise blocker or durable awaited dependency', 400)
      }
      if (mode === 'model' && ['user_pause', 'budget'].includes(input.suspension.reason)) {
        throw new OutcomeJobError('GOAL_USER_CONTROL_REQUIRED',
          'This suspension belongs to a user control or the budget authority', 403)
      }
      if (input.action === 'waiting' && input.suspension.reason === 'helper') {
        const dependency = await tx.agentDelegation.findFirst({ where: {
          id: input.suspension.dependencyId, deliveredAt: null,
          parentRun: { threadId, agentId, goalBudgetRootRunId: goal.budgetRootRunId },
          ...(executingRunId ? { parentRunId: executingRunId } : {}),
        }, select: { parentRunId: true } })
        if (!dependency) throw new OutcomeJobError('GOAL_WAIT_REQUIRED',
          'The awaited helper must belong to this coordinator and Goal root', 409)
        goal.suspension = null // Parent-local wait; helpers continue under the shared root allowance.
      } else goal.suspension = input.suspension
    } else if (input.action === 'complete') {
      await validateEvidence(tx, owner, threadId, input.revision, context, input.evidence ?? [])
      goal.evidence = input.evidence ?? []
      if (goal.evidence.some((e) => !goal.revisions.at(-1)!.spec.criteria.some((c) => c.id === e.criterionId))) {
        throw new OutcomeJobError('GOAL_CRITERION_UNKNOWN', 'Evidence names an unknown criterion', 400)
      }
      const unresolvedRuns = await tx.run.count({ where: { goalBudgetRootRunId: goal.budgetRootRunId,
        status: { in: ['waiting_input', 'waiting_approval', 'pending', 'running'] },
        ...(executingRunId ? { id: { not: executingRunId } } : {})  } })
      const blocks = owner.kind === 'outcome_job' ? await tx.outcomeJobAccessBlock.count({ where: {
        outcomeJobId: owner.id, status: { in: ['waiting', 'ready', 'resuming'] },
      } }) : 0
      const helpers = await tx.agentDelegation.count({ where: { OR: [
        { rootRunId: goal.budgetRootRunId }, { parentRun: { goalBudgetRootRunId: goal.budgetRootRunId } }],
        deliveredAt: null } })
      const problems = completionProblems(goal, unresolvedRuns + blocks + helpers)
      if (problems.length) throw new OutcomeJobError('GOAL_CRITERIA_UNMET', problems.join('; '), 409)
      status = owner.kind === 'outcome_job' ? 'completed' : 'done'
    }
    if (input.action === 'resume' || input.action === 'amend') goal.cursor += 1
    const ticketTerminal = owner.kind === 'ticket_work' && ['stop', 'complete'].includes(input.action)
    await writeGoalMetadata(tx, owner, goal, goal.revisions.at(-1)!.revision, ticketTerminal ? undefined : status)
    if (owner.kind === 'outcome_job' && input.action === 'complete') {
      await tx.outcomeJob.update({ where: { id: owner.id }, data: { completedAt: new Date() } })
    }
    if (input.action === 'resume' || input.action === 'amend') await enqueueGoalDispatch(tx, {
      owner, metadata: goal, actorContext: context, sourceRunId: goal.settledRunIds.at(-1) ?? goal.budgetRootRunId,
    })
    if (ticketTerminal) {
      const work = await tx.agentTicketWork.findUniqueOrThrow({ where: { id: owner.id } })
      const completed = input.action === 'complete'
      await closeTicketWorkSessionsInTransaction(tx, [work], completed ? 'goal_completed' : 'person',
        context.actor.actorType === 'user' ? context.actor.actorId : null)
      await endTicketWork(tx, { work, status: completed ? 'done' : 'cancelled',
        reason: completed ? 'goal_completed' : 'goal_stopped',
        by: context.actor.actorType === 'user' ? context.actor.actorId : `agent:${context.actor.actorId}` })
    }
    if (input.action === 'stop' || input.action === 'pause' || input.action === 'amend') {
      const now = new Date()
      await tx.run.updateMany({ where: { goalBudgetRootRunId: goal.budgetRootRunId,
        status: 'running' }, data: input.action !== 'stop'
        ? { pauseRequestedAt: now, pauseRequestedByUserId: context.actor.actorId }
        : { cancelRequestedAt: now, cancelRequestedByUserId: context.actor.actorId } })
      const pending = await tx.run.findMany({ where: { goalBudgetRootRunId: goal.budgetRootRunId,
        status: 'pending' }, select: { id: true } })
      await tx.run.updateMany({ where: { id: { in: pending.map((r) => r.id) } }, data: {
        status: 'cancelled', cancelRequestedAt: now, finishedAt: now } })
      await tx.task.updateMany({ where: { runId: { in: pending.map((r) => r.id) } }, data: { status: 'cancelled' } })
    }
  })
  if (input.action === 'stop' && owner.kind === 'outcome_job') await stopOutcomeJob(prisma, context, row.id)
  if (input.action === 'resume') {
    const current = await readGoalRow(prisma, owner)
    const goal = parseGoalMetadata(current.goalMetadata)
    if (goal) await resumeGoalPausedHelpers(prisma, {
      goalBudgetRootRunId: goal.budgetRootRunId, actorContext: context, prepareEvidence })
  }
  return getGoal(prisma, context, owner)
}
