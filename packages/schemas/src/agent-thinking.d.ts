import { z } from 'zod';
import { type AgentEffort } from './lifecycle.js';
/**
 * How hard an agent on the organisation's models thinks, relative to its
 * level: Quick, Standard (the level's own setting) or Deep. Super users set
 * what Standard and Deep mean per level (`ModelTierAssignment.effort` and
 * `deepEffort`); a person picks only the relative word, so the choice
 * survives a change of level or plan.
 *
 * Stored as `Agent.thinking`: `quick`, `deep` or null for Standard. The
 * agent's own `effort` stays ignored on the organisation's models.
 *
 * Rule: docs/standards/inference-model-availability.md.
 */
export declare const AGENT_THINKING: readonly ["quick", "standard", "deep"];
export declare const AgentThinkingSchema: z.ZodEnum<["quick", "standard", "deep"]>;
export type AgentThinking = z.infer<typeof AgentThinkingSchema>;
/** What is stored: Standard is the absence of a choice. */
export declare const StoredAgentThinkingSchema: z.ZodNullable<z.ZodEnum<["quick", "deep"]>>;
export type StoredAgentThinking = z.infer<typeof StoredAgentThinkingSchema>;
/** A chosen word as it is stored: Standard is null. */
export declare const storedAgentThinkingOf: (thinking: AgentThinking) => StoredAgentThinking;
/** Whether `candidate` asks the model to think more than `base`. */
export declare const isEffortAbove: (candidate: AgentEffort, base: AgentEffort) => boolean;
/**
 * Quick is one step below the level's Standard, never `none` (switching
 * thinking off is not "quicker", and some models refuse it). Null when
 * Standard is already `low` or below.
 */
export declare const quickEffortFor: (standard: AgentEffort) => AgentEffort | null;
/** The thinking options a level offers, Standard always included. */
export declare const thinkingOptionsFor: (level: {
    effort: AgentEffort;
    deepEffort?: AgentEffort;
}) => AgentThinking[];
/**
 * The effort a run sends for a stored choice on a level. A choice the level
 * no longer offers falls back to Standard, so a plan change never fails a run.
 */
export declare const thinkingEffort: (level: {
    effort: AgentEffort;
    deepEffort?: AgentEffort;
}, thinking: StoredAgentThinking) => AgentEffort;
