import { useTranslation } from 'react-i18next'
import type { SignatureCatalog } from '@nessie/schemas'

import { useChooseSignature } from '../../../facades/email-signature/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { FormError } from '../../shared/FormActions'

export const SignatureChoice = ({ catalog }: { catalog: SignatureCatalog }) => {
  const { t } = useTranslation('emailSignatures')
  const choose = useChooseSignature()
  if (!catalog.canChoose || !catalog.templates.length) return null
  return (
    <label className="grid gap-1">
      <span className="form-field-label">{t('library.myChoice')}</span>
      <select className="admin-input" disabled={choose.isPending}
        value={catalog.signatureId ?? ''} onChange={(event) => choose.mutate(event.currentTarget.value || null)}>
        <option value="">{t('library.default')}</option>
        {(['organization', 'team'] as const).map((scope) => {
          const templates = catalog.templates.filter((template) => template.scope === scope)
          return templates.length ? (
            <optgroup key={scope} label={t(`library.${scope}`)}>
              {templates.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </optgroup>
          ) : null
        })}
      </select>
      {choose.isError ? <FormError>{formErrorMessage(choose.error, t('library.choiceError'))}</FormError> : null}
    </label>
  )
}

export const selectedNamedSignature = (catalog?: SignatureCatalog) =>
  catalog?.templates.find(({ id }) => id === catalog.signatureId)
