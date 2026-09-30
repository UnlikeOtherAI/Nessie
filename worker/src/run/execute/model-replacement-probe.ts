import { resolveEffectiveRunBudget } from '../run-budget.js'
import {
  AgentCardResponseMetadataSchema, AgentModelReplacementSchema, AgentCardSpecSchema,
  type RunExecuteJobPayload,
} from '@nessie/schemas'
import type { InvocationRecord } from '@nessie/runtime'
import { ensureRunPlanContext } from '../plans.js'
import { createRunInference, type RunInference } from './run-inference.js'
import { completeRunExecution } from './completion.js'
import { coverProviderInputComponent } from './provenanced-provider-input.js'
import type { ExecutionDependencies, RunContext, RunPlanContext } from './types.js'
import type { RunSubscriptionBinding } from './subscription-binding.js'
import type { ThinkingRecorder } from './thinking-recorder.js'

/** A disposable provider turn. Only its answer enters the conversation. */
export const runModelReplacementProbe = async (inference: Pick<RunInference, 'runMain'>, input: {
  agentName: string; languageExample: string; timeoutMs?: number; signal?: AbortSignal
}) => {
  const result = await inference.runMain([
    coverProviderInputComponent({ role: 'system', content:
      `You are ${input.agentName}. Your owner has selected a new model for you. `
      + 'Reply with one brief, friendly confirmation that you are available again. '
      + 'Use the language of this note: ' + input.languageExample,
    }, 'generated_utility'),
    coverProviderInputComponent({ role: 'user', content: 'Are you alive?' }, 'generated_utility'),
  ], [], { stream: false, maxOutputTokens: 256, signal: AbortSignal.any([
    AbortSignal.timeout(input.timeoutMs ?? 30_000), ...(input.signal ? [input.signal] : []),
  ]) })
  if (!result.outputText.trim()) throw new Error('The newly selected model returned no reply.')
  return result
}

/** Run through the normal queue, claim, lane, metering and completion gates. */
export const completeModelReplacementProbe = async (
  deps: ExecutionDependencies, payload: RunExecuteJobPayload, context: RunContext,
  input: {
    metadata: unknown; subscription: RunSubscriptionBinding | null; thinkingRecorder: ThinkingRecorder
    signal?: AbortSignal
    invocations: InvocationRecord[]; onPlan: (plan: RunPlanContext) => void
  },
): Promise<boolean> => {
  const response = AgentCardResponseMetadataSchema.shape.agentCardResponse.safeParse(
    (input.metadata as { agentCardResponse?: unknown } | null)?.agentCardResponse,
  )
  if (!response.success) return false
  const card = await deps.prisma.agentCard.findFirst({ where: {
    id: response.data.cardId, responseMessageId: payload.messageId,
    organizationId: context.channel.organizationId, agentId: context.agent.id,
    threadId: context.run.threadId, status: 'resolved', resolvedActionKey: 'replace',
  }, select: { modelReplacement: true, resolutionValues: true, resolvedByUserId: true, spec: true } })
  if (!card?.modelReplacement) return false
  const binding = AgentModelReplacementSchema.parse(card.modelReplacement)
  const selected = (card.resolutionValues as { model?: unknown } | null)?.model
  if (!input.subscription || input.subscription.subscriptionId !== binding.subscriptionId
    || input.subscription.epoch !== binding.epoch || card.resolvedByUserId !== binding.ownerUserId
    || context.agent.ownerUserId !== binding.ownerUserId || context.agent.model !== selected) {
    throw new Error('The selected model or account changed before it could be checked. Send a new request.')
  }
  const plan = await ensureRunPlanContext(deps.prisma, {
    agentId: context.agent.id, channelId: context.channel.id,
    createdByActorId: payload.actorContext.actor.actorId, createdByActorType: payload.actorContext.actor.actorType,
    goal: 'Confirm the newly selected model is available',
    organizationId: context.channel.organizationId, runId: context.run.id,
  })
  input.onPlan(plan)
  const inference = createRunInference(deps, payload, context, {
    budgetModelOverride: null, subscription: input.subscription,
    thinkingRecorder: input.thinkingRecorder, utilityModel: null,
  })
  const spec = AgentCardSpecSchema.parse(card.spec)
  const result = await runModelReplacementProbe(inference, {
    agentName: context.agent.name, languageExample: spec.message ?? spec.title,
    timeoutMs: Math.min(30_000, resolveEffectiveRunBudget(context.agent.runLimits).maxWallclockMs ?? 30_000),
    ...(input.signal ? { signal: input.signal } : {}),
  })
  input.invocations.push(...result.invocations)
  await completeRunExecution(deps, payload, context, plan, {
    invocations: input.invocations, iterations: 1, memories: [], responseText: result.outputText, toolCallsUsed: 0,
  })
  return true
}
