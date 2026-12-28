import { useTranslation } from 'react-i18next'
import { LiveVerificationEvalSchema, type LiveVerificationEval } from '@nessie/schemas'
import { FormField } from '../../../shared/FormField'
import { Input, Select } from '../../../shared/FormControls'

export type EvalDeclarationDraft = {
  method: LiveVerificationEval['method'] | ''
  path?: string
  expectedText?: string
  reason?: string
}

/** Both the visible fields and the submitted method come from the same draft. */
export const liveEvalFor = ({ method, path, expectedText, reason }: EvalDeclarationDraft) => {
  if (!method) return undefined
  const value = method === 'http_get' ? { method, path, expectedStatus: 200, expectedText }
    : method === 'observed_flow' ? { method, mutates: false, ...(reason ? { possibleBlock: reason } : {}) }
      : { method }
  return LiveVerificationEvalSchema.safeParse(value).data ?? null
}

export function LiveEvalDeclaration({ draft, onChange }: {
  draft: EvalDeclarationDraft
  onChange: (draft: EvalDeclarationDraft) => void
}) {
  const { t } = useTranslation('projects')
  const { method, path = '', expectedText = '', reason = '' } = draft

  return <div className="grid gap-2">
    <FormField label={t('verification.evalMethod')}>
      <Select value={method} onChange={event => onChange({
        ...draft, method: event.target.value as EvalDeclarationDraft['method'],
      })}>
        <option value="">{t('verification.evalChecklist')}</option>
        <option value="http_get">{t('verification.evalHttp')}</option>
        <option value="sandbox_ticket">{t('verification.evalSandbox')}</option>
        <option value="observed_flow">{t('verification.evalObserved')}</option>
      </Select>
    </FormField>
    {method === 'http_get' ? <>
      <FormField label={t('verification.evalPath')}>
        <Input value={path} onChange={event => onChange({ ...draft, path: event.target.value })} />
      </FormField>
      <FormField label={t('verification.evalExpectedText')}>
        <Input value={expectedText} onChange={event => onChange({ ...draft, expectedText: event.target.value })} />
      </FormField>
    </> : null}
    {method === 'observed_flow' ? <FormField label={t('verification.evalPossibleBlock')}>
      <Select value={reason} onChange={event => onChange({ ...draft, reason: event.target.value })}>
        <option value="">{t('verification.none')}</option>
        <option value="human_click">{t('verification.reasons.human_click')}</option>
        <option value="hardware">{t('verification.reasons.hardware')}</option>
        <option value="external_credential">{t('verification.reasons.external_credential')}</option>
      </Select>
    </FormField> : null}
  </div>
}
