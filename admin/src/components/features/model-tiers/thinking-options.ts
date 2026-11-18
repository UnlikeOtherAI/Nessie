import {
  AGENT_THINKING,
  thinkingEffort,
  thinkingOptionsFor,
  type AgentThinking,
  type ModelTierAssignment,
  type StoredAgentThinking,
} from '@nessie/schemas'

import { modelTierName, type Translate } from './tier-copy'

/**
 * An agent's Thinking on the organisation's models — Quick, Standard or
 * Deep, relative to its level — as the model field shows it. Pure, so which
 * options a level offers, what is shown chosen and what each says are tested
 * without React. `t` is the `agents` namespace's; `tiersT` `modelTiers`'.
 *
 * docs/standards/inference-model-availability.md.
 */

type Level = Pick<ModelTierAssignment, 'deepEffort' | 'effort' | 'tier'>

/** The choice a stored value is: Standard is the absence of one. */
export const thinkingOf = (stored: StoredAgentThinking | undefined): AgentThinking => stored ?? 'standard'

/** What a choice stores: Standard stores nothing. */
export const storedThinking = (choice: AgentThinking): StoredAgentThinking => (choice === 'standard' ? null : choice)

export type ThinkingView = {
  /** The choice in force on this level: a stored one the level no longer offers falls back to Standard. */
  value: AgentThinking
  /** Every option, the ones this level does not offer disabled. */
  options: { disabled: boolean; value: AgentThinking }[]
  /** The stored choice this level no longer offers, which is why Standard applies. */
  fellBack: AgentThinking | null
}

export const thinkingView = (level: Level, stored: AgentThinking): ThinkingView => {
  const offered = thinkingOptionsFor(level)
  const fellBack = offered.includes(stored) ? null : stored
  return {
    fellBack,
    options: AGENT_THINKING.map((value) => ({ disabled: !offered.includes(value), value })),
    value: fellBack ? 'standard' : stored,
  }
}

/**
 * The line under the control. It says what the choice does, then which
 * options this level does not offer, then — for Deep at the model's highest
 * setting — how long a task can take. A choice the level no longer offers is
 * said first.
 */
export const thinkingHint = (level: Level, view: ThinkingView, t: Translate, tiersT: Translate): string => {
  const name = modelTierName(level.tier, tiersT)
  const lines: string[] = []
  if (view.fellBack) {
    lines.push(t('thinking.fellBack', { choice: t(`thinking.${view.fellBack}.name`), level: name }))
  }
  lines.push(view.value === 'standard' ? t('thinking.standard.hint', { level: name }) : t(`thinking.${view.value}.hint`))
  if (view.value === 'deep' && thinkingEffort(level, 'deep') === 'max') lines.push(t('thinking.deep.hintLong'))
  for (const option of view.options) {
    if (option.disabled && option.value !== view.fellBack) lines.push(t(`thinking.${option.value}.notOffered`, { level: name }))
  }
  return lines.join(' ')
}
