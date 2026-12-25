import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { usePersonalConnectionModel, type LocalInferenceHost } from '../../../facades/local-inference/hooks'
import { FormField } from '../../shared/FormField'
import { Select } from '../../shared/FormControls'

/** Reused from AI plans and the computer's own detail. */
export const useConnectionModel = (host: LocalInferenceHost) => {
  const { t } = useTranslation('settingsConnections')
  const update = usePersonalConnectionModel()
  const [error, setError] = useState<string>()
  const choice = host.modelChoice
  const valueOf = (model: { name: string; manifestDigest: string }) => model.name + '/' + model.manifestDigest
  const selected = choice ? valueOf({ name: choice.modelName, manifestDigest: choice.manifestDigest }) : ''
  const offered = host.models.some(model => valueOf(model) === selected)
  const failed = (cause: Error) => {
    setError(cause instanceof ApiClientError && cause.code === 'CONNECTION_BUSY'
      ? t('localInference.chatgpt.modelBusy')
      : cause instanceof ApiClientError && ['CHOICE_CONFLICT', 'MODEL_CHANGED'].includes(cause.code ?? '')
        ? t('localInference.chatgpt.modelChanged')
        : cause instanceof ApiClientError && cause.code === 'POLICY_DENIED'
          ? t('localInference.chatgpt.modelDenied') : t('localInference.chatgpt.modelFailed'))
  }
  const disabled = update.isPending || host.availability !== 'online' || host.paused || host.models.length === 0
  const select = (value: string) => {
    const model = host.models.find(item => valueOf(item) === value)
    if (!model || disabled) return
    setError(undefined)
    update.mutate({ hostId: host.id, expectedRevision: choice?.revision ?? 0,
      modelName: model.name, manifestDigest: model.manifestDigest }, { onError: failed })
  }
  return { t, update, error, choice, valueOf, selected, offered, disabled, select }
}

export const PersonalConnectionModel = ({ host }: { host: LocalInferenceHost }) => {
  const { t, update, error, choice, valueOf, selected, offered, disabled, select } = useConnectionModel(host)
  return <div className="basis-full max-w-xl">
    <FormField error={error} label={t('localInference.chatgpt.model')}
      help={t('localInference.chatgpt.modelHelp')}>
      <Select disabled={disabled}
        onChange={event => select(event.target.value)} value={selected}>
        <option disabled value="">{t('localInference.chatgpt.chooseModel')}</option>
        {choice && !offered ? <option disabled value={selected}>
          {t('localInference.chatgpt.modelUnavailable', { model: choice.displayName })}
        </option> : null}
        {host.models.map(model => <option key={valueOf(model)} value={valueOf(model)}>
          {model.displayName ?? model.name}
        </option>)}
      </Select>
    </FormField>
    {update.isPending ? <p className="mt-1 text-sm text-[color:var(--tx2)]" role="status">
      {t('localInference.chatgpt.modelSaving')}
    </p> : null}
  </div>
}
