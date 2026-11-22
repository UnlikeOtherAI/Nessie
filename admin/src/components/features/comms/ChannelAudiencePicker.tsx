import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { FormActions } from '../../shared/FormActions'

export type ClientsChannelAudience = 'personal' | 'team'

export const ChannelAudiencePicker = ({ team, onBack, onContinue, onAudienceChange, children, disabled = false, locked, submitLabel }: {
  onAudienceChange?: (audience: ClientsChannelAudience) => void
  children?: ReactNode
  disabled?: boolean
  locked?: boolean
  submitLabel?: string
  team: string
  onBack: () => void
  onContinue: (audience: ClientsChannelAudience) => void
}) => {
  const { t } = useTranslation('comms')
  const [audience, setAudience] = useState<ClientsChannelAudience>('personal')
  return <form className="grid gap-4" onSubmit={(event) => { event.preventDefault(); onContinue(audience) }}>
    {children}
    <fieldset className="grid gap-2" disabled={locked}>
      <legend className="mb-2 font-medium">{t('audience.question')}</legend>
      {(['personal', 'team'] as const).map((value) => (
        <label key={value} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-[color:var(--sep)] p-3">
          <input type="radio" name="channel-audience" value={value} checked={audience === value}
            onChange={() => { setAudience(value); onAudienceChange?.(value) }} />
          <span><span className="block font-medium">{t(`audience.${value}`)}</span>
            <span className="block text-sm text-[color:var(--tx2)]">{t(`audience.${value}Hint`, { team })}</span>
          </span>
        </label>
      ))}
    </fieldset>
    <FormActions>
      <button className="admin-button admin-button-secondary" onClick={onBack} type="button">{t('audience.back')}</button>
      <button className="admin-button admin-button-primary" type="submit" disabled={disabled}>
        {submitLabel ?? t(audience === 'personal' ? 'audience.connectPersonal' : 'audience.connectTeam', { team })}
      </button>
    </FormActions>
  </form>
}
