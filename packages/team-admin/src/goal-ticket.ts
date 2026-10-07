import type { Prisma, PrismaClient } from '@prisma/client'
import { GoalSpecSchema, GoalRevisionSchema, redactDetectedSecrets,
  type AuthorizedActionContext, type GoalOwner, type GoalMetadata, type GoalSpec } from '@nessie/schemas'
import { captureGoalAdmission, requireGoalOwner, goalHash } from './goal-assignment.js'
import { admitInitialGoalBudget } from './goal-budget.js'
import { getGoal, lockGoal, readGoalRow, writeGoalMetadata } from './goal-service.js'
import { OutcomeJobError } from './outcome-job-authority.js'
import { enqueueGoalDispatch } from './goal-dispatch-events.js'

/** An explicit board-editor press activates the existing actor-owned ticket work. */
export const activateTicketGoal = async (prisma: PrismaClient, context: AuthorizedActionContext,
  workId: string, specification?: GoalSpec) => {
  if (context.actor.actorType !== 'user') throw new OutcomeJobError('GOAL_USER_CONTROL_REQUIRED',
    'A person activates ticket goal mode')
  const owner: GoalOwner = { kind: 'ticket_work', id: workId }
  const { row, threadId, agentId } = await requireGoalOwner(prisma, context, owner, true)
  if (row.goalMetadata) return getGoal(prisma, context, owner)
  const work = await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: row.id } })
  if (!['queued', 'active', 'parked', 'waiting_machine'].includes(work.status)) {
    throw new OutcomeJobError('GOAL_TICKET_INACTIVE', 'Reactivate the ticket through its existing workflow first', 409)
  }
  const task = await prisma.task.findUniqueOrThrow({ where: { id: work.taskId } })
  const root = await prisma.run.findFirst({ where: { agentId, threadId,
    triggerMessageId: { not: null } }, orderBy: { createdAt: 'desc' } })
  if (!root?.triggerMessageId) throw new OutcomeJobError('GOAL_TICKET_NOT_STARTED',
    'The ticket must have an admitted work run first', 409)
  if (!root.goalBudgetState) throw new OutcomeJobError('GOAL_ADMISSION_UNAVAILABLE',
    'The existing root requires authoritative usage admission before activating a goal', 409)
  const admissionPayload = await captureGoalAdmission(prisma, root.id)
  const spec = GoalSpecSchema.parse(JSON.parse(redactDetectedSecrets(JSON.stringify(specification ?? {
    schemaVersion: 1, objective: task.title ?? 'Complete the assigned ticket',
    criteria: [{ id: 'ticket-outcome',
      requirement: task.detail || task.title || 'Complete the assigned ticket', required: true }],
  }))))
  const bytes = JSON.stringify({ originalRequest: { ticketId: task.id, title: redactDetectedSecrets(task.title ?? ''),
    detail: redactDetectedSecrets(task.detail ?? '') }, specification: spec })
  const revision = GoalRevisionSchema.parse({ revision: 1, spec, bytes, sha256: goalHash(bytes),
    authorizedByUserId: context.actor.actorId, admittedAt: new Date().toISOString(),
    sourceLineage: { sourceRunId: root.id, sourceMessageId: root.triggerMessageId,
      sourceTaskId: task.id, sourceTaskRevision: task.updatedAt.toISOString(),
      basis: [{ scopeType: 'project', scopeId: work.projectId }], privateSources: [] } })
  await prisma.$transaction(async (tx) => {
    await lockGoal(tx, owner)
    const current = await readGoalRow(tx, owner)
    if (current.goalMetadata) return
    const metadata: GoalMetadata = { admissionPayload, revisions: [revision], budgetRootRunId: root.id,
      suspension: null, pausedAt: null, cursor: 0, noProgressTurns: 0, settledRunIds: [], evidence: [] }
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`root-budget:${root.id}`}, 0))`
    const admittedRoot = await tx.run.findUniqueOrThrow({ where: { id: root.id } })
    await writeGoalMetadata(tx, owner, metadata, 1)
    await tx.run.update({ where: { id: root.id }, data: { goalOwnerKind: owner.kind,
      goalOwnerId: owner.id, goalRevision: 1, goalBudgetRootRunId: root.id,
      goalBudgetState: admitInitialGoalBudget(admittedRoot.goalBudgetState) as Prisma.InputJsonValue } })
    if (work.status === 'active' || work.status === 'queued') await enqueueGoalDispatch(tx, {
      owner, metadata, actorContext: context, sourceRunId: root.id,
    })
  })
  return getGoal(prisma, context, owner)
}
