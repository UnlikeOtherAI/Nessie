import type { InferenceResult } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import { persistInvocationLedgerEvents } from '../inference.js'
import { assertDelegationBudget } from './budget.js'

/** Meter before another branch can spend: terminal persistence remains idempotent. */
export const meterDelegationInference = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  input: { agentId: string; runId: string },
  work: () => Promise<InferenceResult>,
): Promise<InferenceResult> => {
  await assertDelegationBudget(prisma, input.runId)
  const result = await work()
  await persistInvocationLedgerEvents(prisma, {
    actorContext, agentId: input.agentId, runId: input.runId, invocations: result.invocations,
  })
  return result
}
