import { z } from 'zod'

import { AGENT_EFFORTS, type AgentEffort } from './lifecycle.js'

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
export const AGENT_THINKING = ['quick', 'standard', 'deep'] as const
export const AgentThinkingSchema = z.enum(AGENT_THINKING)
export type AgentThinking = z.infer<typeof AgentThinkingSchema>

/** What is stored: Standard is the absence of a choice. */
export const StoredAgentThinkingSchema = z.enum(['quick', 'deep']).nullable()
export type StoredAgentThinking = z.infer<typeof StoredAgentThinkingSchema>

/** A chosen word as it is stored: Standard is null. */
export const storedAgentThinkingOf = (thinking: AgentThinking): StoredAgentThinking =>
  thinking === 'standard' ? null : thinking

const rank = (effort: AgentEffort): number => AGENT_EFFORTS.indexOf(effort)

/** Whether `candidate` asks the model to think more than `base`. */
export const isEffortAbove = (candidate: AgentEffort, base: AgentEffort): boolean => rank(candidate) > rank(base)

/**
 * Quick is one step below the level's Standard, never `none` (switching
 * thinking off is not "quicker", and some models refuse it). Null when
 * Standard is already `low` or below.
 */
export const quickEffortFor = (standard: AgentEffort): AgentEffort | null => {
  const index = rank(standard)
  return index >= rank('medium') ? AGENT_EFFORTS[index - 1] ?? null : null
}

/** The thinking options a level offers, Standard always included. */
export const thinkingOptionsFor = (level: { effort: AgentEffort; deepEffort?: AgentEffort }): AgentThinking[] => [
  ...(quickEffortFor(level.effort) ? ['quick' as const] : []),
  'standard',
  ...(level.deepEffort ? ['deep' as const] : []),
]

/**
 * The effort a run sends for a stored choice on a level. A choice the level
 * no longer offers falls back to Standard, so a plan change never fails a run.
 */
export const thinkingEffort = (
  level: { effort: AgentEffort; deepEffort?: AgentEffort },
  thinking: StoredAgentThinking,
): AgentEffort => {
  if (thinking === 'quick') return quickEffortFor(level.effort) ?? level.effort
  if (thinking === 'deep') return level.deepEffort ?? level.effort
  return level.effort
}
