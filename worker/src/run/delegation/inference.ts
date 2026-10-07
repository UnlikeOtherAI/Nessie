import type { InferenceResult } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import { persistInvocationLedgerEvents } from '../inference.js'
import { assertDelegationBudget } from './budget.js'
import { reserveRootToolCall, settleRootToolCall } from '@nessie/team-admin'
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
  input: { agentId: string; runId: string; name: string; inputSummary: string },
  work: () => Promise<AgenticToolResult>,
): Promise<AgenticToolResult> => {
  await assertDelegationBudget(prisma, input.runId)
  const startedAt = new Date()
  // Do not copy nested result bytes into another telemetry surface. The outer
  // delegate returns them through the normal consumed-source delivery path.
  const call = await prisma.toolCall.create({ data: {
    agentId: input.agentId, runId: input.runId, toolName: input.name,
    inputSummary: 'Inline worker tool call', startedAt,
  }, select: { id: true } })
  let rootRunId: string | undefined
  let admitted = false
  let replay = false
  let effectStartedAt: number | undefined
  let deadline: ReturnType<typeof setTimeout> | undefined
  try {
    const run = await prisma.run.findUniqueOrThrow({ where: { id: input.runId },
      select: { goalBudgetRootRunId: true, delegationRootRunId: true } })
    rootRunId = run.goalBudgetRootRunId ?? run.delegationRootRunId ?? input.runId
    const reservation = await reserveRootToolCall(prisma, {
      rootRunId,
      runId: input.runId, toolCallId: call.id, child: true,
    })
    admitted = true
    replay = reservation.replay
    if (replay) throw new Error('Inline effect reservation already exists; recover its receipt before dispatch.')
    effectStartedAt = Date.now()
    const result = await Promise.race([work(), new Promise<never>((_resolve, reject) => {
      deadline = setTimeout(() => reject(new Error('Inline tool reached its root active execution allowance; effect outcome is unknown.')),
        reservation.maxActiveMs)
    })])
    if (!replay) await settleRootToolCall(prisma, { rootRunId, runId: input.runId, toolCallId: call.id,
      status: 'confirmed', activeMs: Date.now() - effectStartedAt })
    await prisma.toolCall.update({ where: { id: call.id }, data: {
      success: result.success, endedAt: new Date(), durationMs: Date.now() - startedAt.getTime(),
    } })
    return result
  } catch (error) {
    if (admitted && !replay && rootRunId) await settleRootToolCall(prisma, {
      rootRunId, runId: input.runId, toolCallId: call.id, status: 'unknown',
    })
    await prisma.toolCall.update({ where: { id: call.id }, data: {
      success: false, endedAt: new Date(), durationMs: Date.now() - startedAt.getTime(),
    } })
    throw error
  } finally {
    if (deadline) clearTimeout(deadline)
  }
}
