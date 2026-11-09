import { reconcileLegacyLocalRunUsage } from '../local-inference-run-recovery.js'
import { reconcileLocalInferenceUsage } from './local-inference-accounting.js'
import { assertPhysicalRunResumeSettled, initializeRootBudget, GoalBudgetError } from '@nessie/team-admin'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import { resolveRunJobBudget } from '../run-budget.js'
import { ContextDurabilityError } from './context-state-store.js'
import { rethrowRootBudgetAdmission } from './root-budget-retry.js'
import { RunFencedError } from './lifecycle.js'
import type { ExecutionDependencies, RunContext } from './types.js'

/** Admit the existing physical run envelope once, before any setup inference or tool. */
export const initializeRunTechnicalRoot = async (deps: ExecutionDependencies,
  payload: Pick<RunExecuteJobPayload, 'actorContext'>, context: RunContext,
  priorStatus: string, executorToken: string): Promise<void> => {
  const rootRunId = context.run.goalBudgetRootRunId ?? context.run.delegationRootRunId ?? context.run.id
  const root = await deps.prisma.run.findUniqueOrThrow({ where: { id: rootRunId }, select: {
    goalBudgetState: true, localInferenceBindingId: true, personalInferenceSnapshot: true,
  } })
  if (root.goalBudgetState) {
    const physical = rootRunId === context.run.id ? root : await deps.prisma.run.findUniqueOrThrow({
      where: { id: context.run.id }, select: { localInferenceBindingId: true, personalInferenceSnapshot: true },
    })
    const localWeights = Boolean(physical.localInferenceBindingId && !physical.personalInferenceSnapshot)
    if (localWeights) {
      await reconcileLocalInferenceUsage(deps, context.run.id)
    }
    await assertPhysicalRunResumeSettled(deps.prisma, { rootRunId, runId: context.run.id,
      executorToken, includeAnonymous: priorStatus !== 'pending' || rootRunId === context.run.id,
    }).catch(async error => {
      if (error instanceof GoalBudgetError && error.code === 'GOAL_USAGE_UNKNOWN'
        && localWeights && deps.atRestEncryptionKeyRing
        && await reconcileLegacyLocalRunUsage(deps.prisma, context.run.id, deps.atRestEncryptionKeyRing)) {
        await assertPhysicalRunResumeSettled(deps.prisma, { rootRunId, runId: context.run.id,
          executorToken, includeAnonymous: priorStatus !== 'pending' || rootRunId === context.run.id })
        return
      }
      if (error instanceof GoalBudgetError && error.code === 'ROOT_EXECUTOR_CHANGED') {
        throw new RunFencedError(context.run.id)
      }
      rethrowRootBudgetAdmission(error)
    })
    context.run.goalBudgetRootRunId = rootRunId
    return
  }
  // A child cannot invent a zero baseline for a parent that has already worked.
  if (rootRunId !== context.run.id || priorStatus !== 'pending') {
    throw new ContextDurabilityError('An existing root needs its authoritative prior usage before more work')
  }
  const [ledger, physicalTools, checkpoint] = await Promise.all([
    deps.prisma.tokenLedgerEvent.count({ where: { runId: rootRunId } }),
    deps.prisma.toolCall.count({ where: { runId: rootRunId } }),
    deps.prisma.runCheckpoint.count({ where: { runId: rootRunId } }),
  ])
  if (ledger || physicalTools || checkpoint) throw new ContextDurabilityError('Prior root work cannot be admitted as zero usage')
  const budget = resolveRunJobBudget(context.agent.runLimits, payload.actorContext)
  await initializeRootBudget(deps.prisma, { rootRunId,
    initialLimits: { maxTokens: budget.maxTokens, maxCalls: budget.maxIterations,
      maxToolCalls: budget.maxToolCalls, maxActiveMs: budget.maxWallclockMs, maxWallMs: budget.maxWallclockMs },
    initialUsage: { tokens: 0, calls: 0, toolCalls: 0, activeMs: 0 },
  })
  context.run.goalBudgetRootRunId = rootRunId
}
