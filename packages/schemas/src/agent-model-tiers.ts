import { z } from 'zod'

/** The six tiers, least to most capable. The order is the ladder's. */
export const AGENT_MODEL_TIERS = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'] as const
export const AgentModelTierSchema = z.enum(AGENT_MODEL_TIERS)
export type AgentModelTier = z.infer<typeof AgentModelTierSchema>

/** What an agent uses until somebody chooses otherwise. */
export const DEFAULT_AGENT_MODEL_TIER: AgentModelTier = 'medium'

/** A tier's place on the ladder, 0 for Low. */
export const modelTierRank = (tier: AgentModelTier): number => AGENT_MODEL_TIERS.indexOf(tier)
