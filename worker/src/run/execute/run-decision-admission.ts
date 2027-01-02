import { JEV_MODEL_ID } from '@nessie/schemas'
import { randomUUID } from 'node:crypto'
import { serializeDecisionRequest, type DecisionModelClient, type LedgerAttribution,
  type RunDecisionEvaluator } from '@nessie/runtime'
import { reserveRootInference, rootInferenceInvocationId, settleRootInference } from '@nessie/team-admin'
import type { PrismaClient } from '@prisma/client'
import type { RunContext } from './types.js'
import { rethrowRootBudgetAdmission } from './root-budget-retry.js'
import { coverGeneratedUtilityInput } from './provenanced-provider-input.js'
import { ContextDurabilityError } from './context-state-store.js'
import { runInterruptionOf } from './run-control.js'
import { invocationExecutionOf, startRootInvocationLease } from './root-invocation-lease.js'

/** The finite classifier protocol spends the same root allowance as generative calls. */
export const createAdmittedRunDecision = (
  prisma: PrismaClient, context: RunContext, client: DecisionModelClient, attribution: LedgerAttribution,
  /** The run-scoped Stop/Pause signal while the loop executes (`run-control.ts`). */
  controlSignal?: () => AbortSignal | undefined,
): RunDecisionEvaluator => async (input) => {
  const working = coverGeneratedUtilityInput([{ role: 'user', content: JSON.stringify(input.state) }])
  const messages = await context.admitProviderContext?.(working) ?? working
  await context.assertContextSources?.()
  if (messages.some(message => message.role === 'user' && Boolean(message.images?.length))) {
    throw new Error('The finite decision protocol cannot admit visual requirements.')
  }
  const state = { ...input.state, protectedRunContext: messages }
  const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length
  const body = serializeDecisionRequest(JEV_MODEL_ID, state, input.questions)
  const inputTokens = new TextEncoder().encode(body).length + 4096
  // Each admitted criterion yields one finite numeric probability and a choice.
  // UTF8 keys plus generous numeric/protocol framing bound the complete response.
  const maxOutputTokens = 4096 + Object.entries(input.questions).reduce((total, [id, question]) =>
    total + encode(id) * 2 + encode(Object.keys(question.criteria)) * 2
      + Object.keys(question.criteria).length * 64, 0)
  const rootRunId = context.run.goalBudgetRootRunId ?? context.run.delegationRootRunId ?? context.run.id
  const invocationId = rootInferenceInvocationId(context.run.id, randomUUID())
  const execution = invocationExecutionOf(context.run.id)
  const reservation = await reserveRootInference(prisma, {
    runId: context.run.id, rootRunId, invocationId, inputTokens, maxOutputTokens, execution,
    child: Boolean(context.run.delegationInvocationId), activeMs: input.timeoutMs ?? 10_000,
  }).catch(rethrowRootBudgetAdmission)
  if (reservation.maxOutputTokens === undefined || reservation.maxOutputTokens < maxOutputTokens) {
    await settleRootInference(prisma, { rootRunId, invocationId, execution, status: 'unused' })
    throw new Error('The root allowance cannot admit the complete finite decision response.')
  }
  if (reservation.maxActiveMs === undefined) throw new Error('The finite decision protocol requires a timeout')
  const stopLease = startRootInvocationLease(prisma, invocationId, execution)
  const startedAt = Date.now()
  let confirmed = false
  let preDispatchFailure = false
  const control = controlSignal?.()
  // The protocol's own ten-second answer window is its published contract and stays.
  const timeout = AbortSignal.timeout(reservation.maxActiveMs)
  try {
    const result = await client.evaluate({ ...input, state,
      signal: control ? AbortSignal.any([control, timeout]) : timeout,
      onBeforeRequest: async (wire) => {
        try {
          if (wire.body !== body) throw new Error('The finite decision request changed after admission.')
          await context.assertContextSources?.()
          const archive = context.archiveProviderRequest
          if (!archive) throw new ContextDurabilityError('Finite decisions require canonical request archival')
          return await archive({ ...wire, model: JEV_MODEL_ID, protocol: 'jev_systemone' })
        } catch (error) { preDispatchFailure = true; throw error }
      },
      timeoutMs: Math.min(input.timeoutMs ?? 10_000, reservation.maxActiveMs),
      usage: { ...attribution, systemComponent: 'run-decisions' },
      onUsage: async (usage) => {
        await settleRootInference(prisma, { rootRunId, invocationId, execution, status: 'confirmed',
          inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, activeMs: Date.now() - startedAt })
        confirmed = true
      },
    })
    if (!confirmed) await settleRootInference(prisma, { rootRunId, invocationId, execution, status: 'unknown' })
    return result
  } catch (error) {
    // A person's Stop or Pause closes the liability at what was admitted, as
    // `run-inference.ts` does, so a Continue can still spend on this root.
    if (!confirmed) {
      const interrupted = !preDispatchFailure && runInterruptionOf(control) !== null
      await settleRootInference(prisma, interrupted
        ? { rootRunId, invocationId, execution, status: 'confirmed', inputTokens, outputTokens: maxOutputTokens,
          activeMs: Math.min(Date.now() - startedAt, reservation.maxActiveMs) }
        : { rootRunId, invocationId, execution, status: preDispatchFailure ? 'unused' : 'unknown' })
    }
    throw error
  } finally { stopLease() }
}
