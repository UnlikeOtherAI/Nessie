import type { Prisma } from '@prisma/client'
import { GoalOwnerSchema, goalView, parseGoalMetadata } from '@nessie/schemas'
import { lockGoal, readGoalRow, writeGoalMetadata } from './goal-service.js'
import { GoalBudgetError, goalBudgetBlocker, goalBudgetHasUnknownUsage } from './goal-budget.js'
import { OutcomeJobError } from './outcome-job-authority.js'

export type GoalRunBinding = {
  goalOwnerKind: string | null; goalOwnerId: string | null;
  goalRevision: number | null; goalBudgetRootRunId: string | null
}
/** Existing card/approval/helper continuation claims use this one owner admission. */
export const admitGoalResume = async (tx: Prisma.TransactionClient, binding: GoalRunBinding,
  settledDependencyId?: string): Promise<Partial<GoalRunBinding>> => {
  if (!binding.goalOwnerId || !binding.goalOwnerKind) return {}
  const owner = GoalOwnerSchema.parse({ kind: binding.goalOwnerKind, id: binding.goalOwnerId })
  await lockGoal(tx, owner)
  const row = await readGoalRow(tx, owner)
  const metadata = parseGoalMetadata(row.goalMetadata)
  if (!metadata || ['completed', 'stopped', 'done', 'cancelled'].includes(row.status)) {
    throw new OutcomeJobError('GOAL_NOT_ACTIVE', 'The goal is closed', 409)
  }
  const wait = metadata.suspension
  if (wait && settledDependencyId && wait.dependencyId === settledDependencyId) {
    const settled = wait.reason === 'helper' ? await tx.agentDelegation.findFirst({ where: {
      id: settledDependencyId, parentRun: { goalBudgetRootRunId: metadata.budgetRootRunId },
      OR: [{ status: 'completed' }, { status: 'awaiting_input',
        workerResult: { path: ['state'], equals: 'needs_capability' } }],
    }, select: { id: true } }) : wait.reason === 'approval' ? await tx.approvalRequest.findFirst({ where: {
      id: settledDependencyId, status: 'approved', run: { goalOwnerKind: owner.kind, goalOwnerId: owner.id },
    }, select: { id: true } }) : wait.reason === 'question' ? await tx.agentCard.findFirst({ where: {
      id: settledDependencyId, status: 'resolved', waitRun: { goalOwnerKind: owner.kind, goalOwnerId: owner.id },
    }, select: { id: true } }) : wait.reason === 'access' && owner.kind === 'outcome_job'
      ? await tx.outcomeJobAccessBlock.findFirst({ where: { id: settledDependencyId,
          outcomeJobId: owner.id, status: 'resolved' }, select: { id: true } }) : null
    if (settled) {
      metadata.suspension = null
      metadata.noProgressTurns = 0
      await writeGoalMetadata(tx, owner, metadata, row.goalRevision)
    }
  }
  const root = await tx.run.findUniqueOrThrow({ where: { id: metadata.budgetRootRunId },
    select: { goalBudgetState: true } })
  const state = goalView(owner, row.status, metadata).state
  if ((state === 'active' || metadata.suspension?.reason === 'budget')
    && goalBudgetHasUnknownUsage(root.goalBudgetState)) {
    throw new GoalBudgetError('GOAL_USAGE_UNKNOWN',
      'Unknown execution usage must be reconciled before spending')
  }
  if (state !== 'active' || goalBudgetBlocker(root.goalBudgetState)) {
    throw new OutcomeJobError('GOAL_NOT_ACTIVE', 'Goal spending is suspended', 409)
  }
  return { goalOwnerKind: owner.kind, goalOwnerId: owner.id, goalRevision: row.goalRevision,
    goalBudgetRootRunId: metadata.budgetRootRunId }
}
