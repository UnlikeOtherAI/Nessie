import { DEFAULT_AGENT_MODEL_TIER, type AgentRecord } from '@nessie/schemas'

/** An agent's model as tool output states it: its own model by pair, else its level and Thinking. */
export const describeAgentModel = (
  agent: Pick<AgentRecord, 'model' | 'modelTier' | 'provider' | 'thinking'>,
): string =>
  agent.model
    ? `model: ${agent.provider ?? '?'}/${agent.model}`
    : `model level: ${agent.modelTier ?? DEFAULT_AGENT_MODEL_TIER} (organisation's models), `
      + `thinking: ${agent.thinking ?? 'standard'}`
