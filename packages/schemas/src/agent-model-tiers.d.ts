import { z } from 'zod';
/** The six tiers, least to most capable. The order is the ladder's. */
export declare const AGENT_MODEL_TIERS: readonly ["low", "medium", "high", "xhigh", "max", "ultra"];
export declare const AgentModelTierSchema: z.ZodEnum<["low", "medium", "high", "xhigh", "max", "ultra"]>;
export type AgentModelTier = z.infer<typeof AgentModelTierSchema>;
/** What an agent uses until somebody chooses otherwise. */
export declare const DEFAULT_AGENT_MODEL_TIER: AgentModelTier;
/** A tier's place on the ladder, 0 for Low. */
export declare const modelTierRank: (tier: AgentModelTier) => number;
