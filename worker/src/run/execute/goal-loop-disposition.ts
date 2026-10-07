import { goalView, parseGoalMetadata } from '@nessie/team-admin'
import type { GoalOwner } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import { ContextDurabilityError, readContextView } from './context-state-store.js'
import type { RunContext } from './types.js'

/** Existing Goal owner disposition closes this physical turn without fabricating cancellation. */
export const goalWorkSettled = async (prisma: PrismaClient, context: RunContext, boundary?: 'effects'): Promise<boolean> => {
  const rootId = context.run.goalBudgetRootRunId
  if (!rootId) return false
  const root = await prisma.run.findUniqueOrThrow({ where: { id: rootId },
    select: { goalOwnerKind: true, goalOwnerId: true } })
  if (!root.goalOwnerKind || !root.goalOwnerId) return false
  const owner = { kind: root.goalOwnerKind as GoalOwner['kind'], id: root.goalOwnerId }
  const record = owner.kind === 'outcome_job'
    ? await prisma.outcomeJob.findUniqueOrThrow({ where: { id: owner.id } })
    : await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: owner.id } })
  const metadata = parseGoalMetadata(record.goalMetadata)
  if (!metadata) throw new ContextDurabilityError('The bound Goal owner disposition is unavailable')
  const state = goalView(owner, record.status, metadata).state
  // Pause and technical wind-down retain their existing classified checkpoint paths.
  if (state === 'paused' || state === 'budget_limited') return false
  if (boundary !== 'effects' && context.run.delegationAwaitingResults) return true
  const pinnedRevision = context.run.goalRevision ?? (await readContextView(prisma, context.run.id))?.goalRevision
  return (pinnedRevision != null && record.goalRevision !== pinnedRevision) || state !== 'active'
}
