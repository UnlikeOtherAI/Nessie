import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LiveVerificationEvalSchema, type LiveVerificationEval } from '@nessie/schemas'
import { FormField } from '../../../shared/FormField'
import { Input, Select } from '../../../shared/FormControls'

type Method = LiveVerificationEval['method'] | ''

export function LiveEvalDeclaration({ onChange }: {
  onChange: (spec: LiveVerificationEval | null | undefined) => void
}) {
  const { t } = useTranslation('projects')
  const [method, setMethod] = useState<Method>('')
  const [path, setPath] = useState('')
  const [expectedText, setExpectedText] = useState('')
  const [reason, setReason] = useState('')
  const publish = (kind: Method, route = path, text = expectedText, block = reason) => {
    if (!kind) {
      onChange(undefined)
      return
    }
    const value = kind === 'http_get' ? { method: kind, path: route, expectedStatus: 200, expectedText: text }
      : kind === 'observed_flow' ? { method: kind, mutates: false, ...(block ? { possibleBlock: block } : {}) }
      : { method: kind }
    onChange(LiveVerificationEvalSchema.safeParse(value).data ?? null)
  }

  return <div className="grid gap-2">
    <FormField label={t('verification.evalMethod')}>
      <Select value={method} onChange={event => {
        const value = event.target.value as Method
        setMethod(value)
        publish(value)
      }}>
        <option value="">{t('verification.evalChecklist')}</option>
        <option value="http_get">{t('verification.evalHttp')}</option>
        <option value="sandbox_ticket">{t('verification.evalSandbox')}</option>
        <option value="observed_flow">{t('verification.evalObserved')}</option>
      </Select>
    </FormField>
    {method === 'http_get' ? <>
      <FormField label={t('verification.evalPath')}>
        <Input value={path} onChange={event => { setPath(event.target.value); publish(method, event.target.value) }} />
      </FormField>
      <FormField label={t('verification.evalExpectedText')}>
        <Input value={expectedText} onChange={event => {
          setExpectedText(event.target.value)
          publish(method, path, event.target.value)
        }} />
      </FormField>
    </> : null}
    {method === 'observed_flow' ? <FormField label={t('verification.evalPossibleBlock')}>
      <Select value={reason} onChange={event => {
        setReason(event.target.value)
        publish(method, path, expectedText, event.target.value)
      }}>
        <option value="">{t('verification.none')}</option>
        <option value="human_click">{t('verification.reasons.human_click')}</option>
        <option value="hardware">{t('verification.reasons.hardware')}</option>
        <option value="external_credential">{t('verification.reasons.external_credential')}</option>
      </Select>
    </FormField> : null}
  </div>
}
