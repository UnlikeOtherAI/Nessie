import { randomUUID } from 'node:crypto'
import type { DecisionModelClient, LedgerAttribution, RunDecisionEvaluator } from '@nessie/runtime'
import { reserveRootInference, settleRootInference } from '@nessie/team-admin'
import type { PrismaClient } from '@prisma/client'
import type { RunContext } from './types.js'
import { rethrowRootBudgetAdmission } from './root-budget-retry.js'
import { coverGeneratedUtilityInput } from './provenanced-provider-input.js'

/** The finite classifier protocol spends the same root allowance as generative calls. */
export const createAdmittedRunDecision = (
  prisma: PrismaClient, context: RunContext, client: DecisionModelClient, attribution: LedgerAttribution,
): RunDecisionEvaluator => async (input) => {
  const working = coverGeneratedUtilityInput([{ role: 'user', content: JSON.stringify(input.state) }])
  const messages = await context.admitProviderContext?.(working) ?? working
  await context.assertContextSources?.()
  const state = { ...input.state, protectedRunContext: messages }
  const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length
  const inputTokens = encode({ model: 'typesafe-ai/jev', state, questions: input.questions }) + 4096
  // Each admitted criterion yields one finite numeric probability and a choice.
  // UTF8 keys plus generous numeric/protocol framing bound the complete response.
  const maxOutputTokens = 4096 + Object.entries(input.questions).reduce((total, [id, question]) =>
    total + encode(id) * 2 + encode(Object.keys(question.criteria)) * 2
      + Object.keys(question.criteria).length * 64, 0)
  const rootRunId = context.run.goalBudgetRootRunId ?? context.run.delegationRootRunId ?? context.run.id
  const invocationId = randomUUID()
  const reservation = await reserveRootInference(prisma, {
    rootRunId, invocationId, inputTokens, maxOutputTokens,
    child: Boolean(context.run.delegationInvocationId),
  }).catch(rethrowRootBudgetAdmission)
  if (reservation.maxOutputTokens < maxOutputTokens) {
    await settleRootInference(prisma, { rootRunId, invocationId, status: 'unused' })
    throw new Error('The root allowance cannot admit the complete finite decision response.')
  }
  const startedAt = Date.now()
  let confirmed = false
  try {
    const result = await client.evaluate({ ...input, state,
      timeoutMs: Math.min(input.timeoutMs ?? 10_000, reservation.maxActiveMs),
      usage: { ...attribution, systemComponent: 'run-decisions' },
      onUsage: async (usage) => {
        await settleRootInference(prisma, { rootRunId, invocationId, status: 'confirmed',
          inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, activeMs: Date.now() - startedAt })
        confirmed = true
      },
    })
    if (!confirmed) await settleRootInference(prisma, { rootRunId, invocationId, status: 'unknown' })
    return result
  } catch (error) {
    if (!confirmed) await settleRootInference(prisma, { rootRunId, invocationId, status: 'unknown' })
    throw error
  }
}
