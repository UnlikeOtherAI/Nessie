import { useTranslation } from 'react-i18next'
import { claimError } from '../../../../lib/claimed-errors'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { useSetTelephoneVoice, useTelephoneVoice,
  type TelephoneVoiceChoice } from '../../../../facades/agents/telephone-voice'
import { FormField } from '../../../shared/FormField'
import { Select } from '../../../shared/FormControls'
import { Notice } from '../../../primitives/Notice'
import { QueryState } from '../../../shared/QueryState'

type Props = { agentId: string; readOnly: boolean }

/** Only Ledger-admitted voice models are selectable; unavailable providers stay visible. */
export function useAgentTelephoneSettings(agentId: string) {
  const { t } = useTranslation('agentPage')
  const { models, choice } = useTelephoneVoice(agentId)
  const save = useSetTelephoneVoice(agentId)
  // A refused choice must be selectable again. Only the pending write can
  // temporarily stand in for the last confirmed choice.
  const selected = save.isPending ? save.variables : choice.data
  const options = models.data?.models ?? []
  const current = options.find(option => option.provider === selected?.provider
    && option.model === selected?.model) ?? options[0]
  const voice = current?.voices.some(option => option.voice === selected?.voice)
    ? selected?.voice : current?.voices[0]?.voice
  const put = (next: TelephoneVoiceChoice) => save.mutate(next, { onError: claimError })
  const failed = [models, choice].filter(read => read.isError)
  const reads = {
    isError: failed.length > 0,
    isLoading: !failed.length && (models.isPending || choice.isPending),
    refetch: () => { for (const read of failed) void read.refetch() },
  }

  return { t, models, reads, save, options, current, voice, put }
}

export const AgentTelephoneVoiceSettings = ({ agentId, readOnly }: Props) => {
  const { t, models, reads, save, options, current, voice, put } = useAgentTelephoneSettings(agentId)
  if (reads.isLoading || reads.isError) return (
    <QueryState query={reads} loadingLabel={t('settings.telephoneLoading')}
      errorLabel={t('settings.telephoneUnavailable')}>
      {() => null}
    </QueryState>
  )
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
      {save.isError ? <Notice role="alert" size="sm" tone="danger">
        {formErrorMessage(save.error, t('settings.telephoneSaveFailed'))}
      </Notice> : null}
    </div>
  )
}
