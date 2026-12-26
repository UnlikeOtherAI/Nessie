import { z } from 'zod'

import { RUN_FAILURES_WITHOUT_A_MODEL } from './ticket-stalls.js'

/**
 * Run failures that say the agent's AI model cannot answer until a person acts:
 * tops up the provider, repairs its key, or chooses another model
 * (docs/standards/capability-health-alerts.md → "An agent's AI model").
 * A team out of its own credits hears from billing instead.
 */
export const isAgentModelFailure = (reason: string): boolean =>
  reason !== 'credits_exhausted' && RUN_FAILURES_WITHOUT_A_MODEL.has(reason)

/** One bell row per agent and health revision: `agent-model-health:<agent>:<revision>`. */
export const agentModelHealthAlertKey = (agentId: string, healthRevision: number): string =>
  `agent-model-health:${agentId}:${healthRevision}`

/** What an `agent_model_health` row keeps; the bell shows no failure detail. */
export const AgentModelHealthAlertMetadataSchema = z.object({ reason: z.string().min(1).max(80) }).strict()
export type AgentModelHealthAlertMetadata = z.infer<typeof AgentModelHealthAlertMetadataSchema>
