import { noteAgentModelFailure, noteAgentModelWorks } from '@nessie/team-admin'
import type { AgentFailureNoticeKey, RunExecuteJobPayload } from '@nessie/schemas'
import { resolveEffectiveUserId } from '../pa-tools/access.js'
import { isInteractiveRun } from './continuation.js'
import type { ExecutionDependencies, RunContext } from './types.js'

/**
 * A run using a pinned cloud model override (`outcomeModelProvider`) or a
 * single person's private choice on a shared built-in agent does not speak for
 * the agent's own configured model.
 */
const isPerRunModelOverride = (context: RunContext): boolean =>
  Boolean(context.run.outcomeModelProvider)
  || Boolean(
    context.agent.systemManaged && (
      context.run.localInferenceBindingId
      || context.run.modelSubscriptionId
      || context.run.personalInferenceSnapshot
      || context.agent.localInferenceBindingId
      || context.agent.modelSubscriptionId
      || context.agent.provider === 'local/ollama'
      || context.agent.provider === 'executor/chatgpt'
    ),
  )

/**
 * The run's end tells the agent's model health
 * (docs/standards/capability-health-alerts.md → "An agent's AI model").
 * Neither call may decide how the run ends: the next run says it again.
 */
export const noteModelFailure = async (
  deps: ExecutionDependencies, payload: RunExecuteJobPayload, context: RunContext, reason: AgentFailureNoticeKey,
): Promise<void> => {
  if (isPerRunModelOverride(context)) return
  try {
    await noteAgentModelFailure(deps.prisma, {
      agentId: context.agent.id,
      reason,
      toldUserId: isInteractiveRun(payload) ? resolveEffectiveUserId({ actorContext: payload.actorContext }) : null,
    })
  } catch (error) {
    console.error(`[worker] run ${context.run.id}: could not record that the agent's model does not answer`, error)
  }
}

export const noteModelWorks = async (deps: ExecutionDependencies, context: RunContext): Promise<void> => {
  if (isPerRunModelOverride(context)) return
  try {
    await noteAgentModelWorks(deps.prisma, context.agent.id)
  } catch (error) {
    console.error(`[worker] run ${context.run.id}: could not record that the agent's model answers again`, error)
  }
}
