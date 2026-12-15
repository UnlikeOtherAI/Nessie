import type { AgentThinking, ModelTierAssignment } from '@nessie/schemas'
import { useId } from 'react'
import { useTranslation } from 'react-i18next'

import { ChoiceGroup } from '../../../shared/ChoiceGroup'
import { thinkingHint, thinkingView } from '../../model-tiers/thinking-options'

type AgentThinkingFieldProps = {
  disabled?: boolean
  /** The level the agent runs on here: its Standard and Deep, which decide what is offered. */
  level: Pick<ModelTierAssignment, 'deepEffort' | 'effort' | 'tier'>
  onChange: (thinking: AgentThinking) => void
  /** The agent's stored choice; Standard when it has none. */
  value: AgentThinking
}

/**
 * Thinking, under the model field while the selection is a level: Quick,
 * Standard or Deep, relative to what the level is set up for. One line under
 * it says what the choice does and what this level does not offer
 * (docs/standards/inference-model-availability.md).
 */
export const AgentThinkingField = ({ disabled = false, level, onChange, value }: AgentThinkingFieldProps) => {
  const { t } = useTranslation('agents')
  const { t: tiersT } = useTranslation('modelTiers')
  const hintId = useId()
  const view = thinkingView(level, value)
  return (
    <div aria-describedby={hintId} className="grid gap-1.5" data-testid="agent-thinking">
      <ChoiceGroup
        label={t('thinking.label')}
        onChange={(next) => { if (!disabled) onChange(next) }}
        options={view.options.map((option) => ({
          disabled: disabled || option.disabled,
          label: t(`thinking.${option.value}.name`),
          value: option.value,
        }))}
        value={view.value}
      />
      <p className="text-xs leading-5 text-[color:var(--tx3)]" id={hintId}>
        {thinkingHint(level, view, t, tiersT)}
      </p>
    </div>
  )
}
