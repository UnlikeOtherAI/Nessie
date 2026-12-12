import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { COMMS_AGENT_INSTRUCTIONS_MAX_CHARS } from '@nessie/schemas'

import { Textarea } from '../../components/shared/FormControls'
import { SaveStatus } from '../../components/shared/SaveStatus'
import { useAutosave } from '../../hooks/useAutosave'

/**
 * What the channel's team tells the agent that answers it: one box under the
 * agent's role, saved as it is typed. It reaches the agent when a customer's
 * message arrives on this channel, apart from the customer's own words — the
 * runs a customer wakes, which is why it shows only for those roles.
 */
export const ChannelAgentInstructions = ({ initial, onSave }: {
  initial: string | null
  /** Saves the text, with the agent's current role; an empty string removes it. */
  onSave: (instructions: string) => Promise<unknown>
}) => {
  const { t } = useTranslation('comms')
  const id = useId()
  const [text, setText] = useState(initial ?? '')
  const autosave = useAutosave<{ instructions: string }>((patch) => onSave(patch.instructions))
  return (
    <div className="space-y-1 pt-2" data-testid="channel-agent-instructions">
      <label className="block text-xs text-[color:var(--tx3)]" htmlFor={id}>
        {t('agents.instructions.label')}
      </label>
      <Textarea
        id={id}
        maxLength={COMMS_AGENT_INSTRUCTIONS_MAX_CHARS}
        onBlur={autosave.flush}
        onChange={(event) => {
          setText(event.target.value)
          autosave.saveAfterRest({ instructions: event.target.value })
        }}
        placeholder={t('agents.instructions.placeholder')}
        rows={4}
        value={text}
      />
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-xs text-[color:var(--tx3)]">{t('agents.instructions.help')}</p>
        <SaveStatus onRetry={autosave.retry} state={autosave.state} />
      </div>
    </div>
  )
}
