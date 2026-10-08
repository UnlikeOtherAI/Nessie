import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FormField } from '../../shared/FormField'
import { Input, Select } from '../../shared/FormControls'
import { Section } from '../../shared/PageBody'
import { useSmsAction } from '../../../facades/sms/hooks'
import type { SmsApplication, SmsBusiness } from '../../../facades/sms/contracts'
import { SmsError } from './SmsPage'

export const ApplicationRequirements = ({ application, business, onSaved }: {
  application: SmsApplication; business: SmsBusiness; onSaved: () => void
}) => {
  const { t } = useTranslation('sms')
  const [fields, setFields] = useState(application.fields)
  const [documents, setDocuments] = useState(application.documentIds)
  const action = useSmsAction()
  return <Section title={t('applicationDetails')} description={t('dynamicRequirements')}>
    <form className="grid gap-5" onSubmit={(event) => {
      event.preventDefault()
      action.mutate({ path: 'applications/' + application.id + '/save', body: {
        fields, documentIds: documents, revision: application.revision,
      } }, { onSuccess: onSaved })
    }}>
      {application.issues.length > 0 && <div role="alert" className="grid gap-2 text-[color:var(--danger-text)]">
        {application.issues.map((issue) => <p key={issue.key}>{issue.message}</p>)}
      </div>}
      {application.requirements.filter((requirement) => !requirement.when
        || fields[requirement.when.key] === requirement.when.equals).map((requirement) => <FormField
        key={requirement.key}
        label={requirement.label} help={requirement.hint} required={requirement.required}
        error={application.issues.find((issue) => issue.key === requirement.key)?.message}>
        {requirement.type === 'document' ? <Select required={requirement.required}
          value={documents.find((id) => business.documents.some((document) =>
            document.id === id && document.kind === requirement.key)) ?? ''}
          onChange={(event) => setDocuments([...documents.filter((id) => !business.documents.some((document) =>
            document.id === id && document.kind === requirement.key)), event.target.value].filter(Boolean))}>
          <option value="">{t('selectDocument')}</option>
          {business.documents.filter((document) => document.kind === requirement.key).map((document) =>
            <option key={document.id} value={document.id} disabled={document.status !== 'ready'}>
              {document.name} · {t(`status.${document.status}`)}
            </option>)}
        </Select> : requirement.type === 'select' ? <Select required={requirement.required}
          value={fields[requirement.key] ?? ''}
          onChange={(event) => setFields({ ...fields, [requirement.key]: event.target.value })}>
          <option value="">{t('selectAnswer')}</option>
          {requirement.options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </Select> : <Input required={requirement.required} type={requirement.type} value={fields[requirement.key] ?? ''}
          onChange={(event) => setFields({ ...fields, [requirement.key]: event.target.value })} />}
      </FormField>)}
      <p className="text-sm text-[color:var(--tx2)]">{t('addDocumentsInBusiness')}</p>
      <SmsError error={action.error ? formErrorMessage(action.error, action.error.message) : undefined} />
      <div className="flex flex-wrap gap-3">
        <button type="button" className="admin-button admin-button-secondary" disabled={action.isPending}
          onClick={() => action.mutate({ path: 'applications/' + application.id + '/draft', body: {
            fields, documentIds: documents, revision: application.revision,
          } })}>{t('saveDraft')}</button>
        <button type="submit" className="admin-button admin-button-primary" disabled={action.isPending}>{t('continue')}</button>
      </div>
    </form>
  </Section>
}
