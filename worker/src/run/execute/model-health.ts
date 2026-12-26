import { noteAgentModelFailure, noteAgentModelWorks } from '@nessie/team-admin'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import { resolveEffectiveUserId } from '../pa-tools/access.js'
import type { FailoverReason } from '../error-classification.js'
import { isInteractiveRun } from './continuation.js'
import type { ExecutionDependencies, RunContext } from './types.js'

/**
 * The run's end tells the agent's model health
 * (docs/standards/capability-health-alerts.md → "An agent's AI model").
 * Neither call may decide how the run ends: the next run says it again.
 */
export const noteModelFailure = async (
  deps: ExecutionDependencies, payload: RunExecuteJobPayload, context: RunContext, reason: FailoverReason,
): Promise<void> => {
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
  try {
    await noteAgentModelWorks(deps.prisma, context.agent.id)
  } catch (error) {
    console.error(`[worker] run ${context.run.id}: could not record that the agent's model answers again`, error)
  }
}
