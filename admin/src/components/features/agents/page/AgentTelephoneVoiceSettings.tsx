import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { useSetTelephoneVoice, useTelephoneVoice,
  type TelephoneVoiceChoice } from '../../../../facades/agents/telephone-voice'
import { FormField } from '../../../shared/FormField'
import { Select } from '../../../shared/FormControls'
import { Skeleton } from '../../../primitives/Skeleton'

type Props = { agentId: string; readOnly: boolean }

/** Only Ledger-admitted voice models are selectable; unavailable providers stay visible. */
export function useAgentTelephoneSettings(agentId: string) {
  const { t } = useTranslation('agentPage')
  const { models, choice } = useTelephoneVoice(agentId)
  const save = useSetTelephoneVoice(agentId)
  const [draft, setDraft] = useState<TelephoneVoiceChoice | null>(null)
  const selected = draft ?? choice.data
  const options = models.data?.models ?? []
  const current = options.find(option => option.provider === selected?.provider
    && option.model === selected?.model) ?? options[0]
  const voice = current?.voices.some(option => option.voice === selected?.voice)
    ? selected?.voice : current?.voices[0]?.voice
  const put = (next: TelephoneVoiceChoice) => {
    setDraft(next)
    save.mutate(next, { onSuccess: () => setDraft(null) })
  }

  return { t, models, choice, save, options, current, voice, put }
}

export const AgentTelephoneVoiceSettings = ({ agentId, readOnly }: Props) => {
  const { t, models, choice, save, options, current, voice, put } = useAgentTelephoneSettings(agentId)
  if (models.isPending || choice.isPending) return <Skeleton label={t('settings.telephoneLoading')} variant="list" />
  if (models.isError || choice.isError) return <p role="alert" className="text-sm text-[color:var(--danger-text)]">
    {t('settings.telephoneUnavailable')}
  </p>
  return (
    <div className="grid gap-4">
      {current ? (
        <div className="grid gap-4 md:grid-cols-2">
          <FormField id="agent-telephone-model" label={t('settings.telephoneModel')}>
            <Select
              disabled={readOnly || save.isPending}
              onChange={(event) => {
                const model = options.find(option =>
                  `${option.provider}/${option.model}` === event.target.value)
                if (!model) return
                put({ enabled: true, provider: model.provider, model: model.model,
                  voice: model.voices[0]?.voice ?? null })
              }}
              value={`${current.provider}/${current.model}`}
            >
              {options.map(option => <option key={`${option.provider}/${option.model}`}
                value={`${option.provider}/${option.model}`}>
                {option.provider === 'openai' ? t('settings.telephoneOpenAi') : option.provider} · {option.model}
              </option>)}
            </Select>
          </FormField>
          <FormField id="agent-telephone-voice" label={t('settings.telephoneVoice')}>
            <Select
              disabled={readOnly || save.isPending}
              onChange={(event) => put({ enabled: true, provider: current.provider,
                model: current.model, voice: event.target.value })}
              value={voice ?? ''}
            >
              {current.voices.map(option => <option key={option.voice} value={option.voice}>
                {option.voice}
              </option>)}
            </Select>
          </FormField>
        </div>
      ) : <p className="text-sm text-[color:var(--tx3)]">
        {t('settings.telephoneNoModel')}
      </p>}
      {models.data?.unavailable.length ? (
        <p className="text-xs text-[color:var(--tx3)]">
          {t('settings.telephoneOtherProviders', {
            providers: models.data.unavailable.map(item => item.provider === 'gemini'
              ? 'Gemini' : item.provider === 'inception' ? 'Inception' : item.provider).join(', '),
          })}
        </p>
      ) : null}
      {save.isError ? <p role="alert" className="text-sm text-[color:var(--danger-text)]">
        {formErrorMessage(save.error, t('settings.telephoneSaveFailed'))}
      </p> : null}
    </div>
  )
}
