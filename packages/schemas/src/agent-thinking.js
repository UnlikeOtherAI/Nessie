import { z } from 'zod';
import { AGENT_EFFORTS } from './lifecycle.js';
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
export const AGENT_THINKING = ['quick', 'standard', 'deep'];
export const AgentThinkingSchema = z.enum(AGENT_THINKING);
/** What is stored: Standard is the absence of a choice. */
export const StoredAgentThinkingSchema = z.enum(['quick', 'deep']).nullable();
/** A chosen word as it is stored: Standard is null. */
export const storedAgentThinkingOf = (thinking) => thinking === 'standard' ? null : thinking;
const rank = (effort) => AGENT_EFFORTS.indexOf(effort);
/** Whether `candidate` asks the model to think more than `base`. */
export const isEffortAbove = (candidate, base) => rank(candidate) > rank(base);
/**
 * Quick is one step below the level's Standard, never `none` (switching
 * thinking off is not "quicker", and some models refuse it). Null when
 * Standard is already `low` or below.
 */
export const quickEffortFor = (standard) => {
    const index = rank(standard);
    return index >= rank('medium') ? AGENT_EFFORTS[index - 1] ?? null : null;
};
/** The thinking options a level offers, Standard always included. */
export const thinkingOptionsFor = (level) => [
    ...(quickEffortFor(level.effort) ? ['quick'] : []),
    'standard',
    ...(level.deepEffort ? ['deep'] : []),
];
/**
 * The effort a run sends for a stored choice on a level. A choice the level
 * no longer offers falls back to Standard, so a plan change never fails a run.
 */
export const thinkingEffort = (level, thinking) => {
    if (thinking === 'quick')
        return quickEffortFor(level.effort) ?? level.effort;
    if (thinking === 'deep')
        return level.deepEffort ?? level.effort;
    return level.effort;
};
