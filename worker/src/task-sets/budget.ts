import { admitRunToBudget } from '@nessie/runtime'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import type { ExecutionDependencies } from '../run/execute/types.js'
import { resolveRunBackstop } from '../run/run-budget.js'
import type { TaskSetClaim } from './processor.js'

export const checkTaskSetBudget = async (
  deps: ExecutionDependencies, claim: TaskSetClaim, organizationPays: boolean,
): Promise<void> => {
  const limits = resolveRunBackstop()
  if (!organizationPays) return
  const actor = AuthorizedActionContextSchema.parse(claim.set.launchOrigin)
  await admitRunToBudget(deps.prisma, actor.tenant, {
    isHuman: false, runId: claim.attempt.runId,
    estimate: {
      tokens: limits.maxTokens, costUsd: limits.maxCostCents === undefined ? undefined : limits.maxCostCents / 100,
    },
  })
}
