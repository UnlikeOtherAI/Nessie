import type { InferenceResult } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import { persistInvocationLedgerEvents } from '../inference.js'
import { assertDelegationBudget } from './budget.js'
import { runRootBudgetedTool } from '../execute/root-tool-admission.js'
import type { AgenticToolResult } from '../tool-types.js'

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

/** Inline branches have no separate run, but every tool still spends its family's allowance. */
export const meterDelegationInlineTool = async (
  prisma: PrismaClient,
  input: { agentId: string; runId: string; name: string; inputSummary: string; activeMs?: number
    knownUsageOnFailure?: boolean },
  work: (signal?: AbortSignal, expiresBy?: Date) => Promise<AgenticToolResult>,
): Promise<AgenticToolResult> => {
  await assertDelegationBudget(prisma, input.runId)
  const startedAt = new Date()
  // Do not copy nested result bytes into another telemetry surface. The outer
  // delegate returns them through the normal consumed-source delivery path.
  const call = await prisma.toolCall.create({ data: {
    agentId: input.agentId, runId: input.runId, toolName: input.name,
    inputSummary: 'Inline worker tool call', startedAt,
  }, select: { id: true } })
  try {
    const run = await prisma.run.findUniqueOrThrow({ where: { id: input.runId },
      select: { goalBudgetRootRunId: true, delegationRootRunId: true } })
    const result = await runRootBudgetedTool(prisma, {
      rootRunId: run.goalBudgetRootRunId ?? run.delegationRootRunId ?? input.runId,
      runId: input.runId, toolCallId: call.id, toolName: input.name, child: true, activeMs: input.activeMs,
      knownUsageOnFailure: input.knownUsageOnFailure,
    }, work)
    await prisma.toolCall.update({ where: { id: call.id }, data: {
      success: result.success, endedAt: new Date(), durationMs: Date.now() - startedAt.getTime(),
    } })
    return result
  } catch (error) {
    await prisma.toolCall.update({ where: { id: call.id }, data: {
      success: false, endedAt: new Date(), durationMs: Date.now() - startedAt.getTime(),
    } })
    throw error
  }
}
