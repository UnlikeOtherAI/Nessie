import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FormField } from '../../shared/FormField'
import { Input, Select } from '../../shared/FormControls'
import { Section } from '../../shared/PageBody'
import { useSmsAction } from '../../../facades/sms/hooks'
import type { SmsApplication, SmsBusiness } from '../../../facades/sms/contracts'
import { SmsError } from './SmsPage'
import { ApplicationDocument } from './ApplicationDocument'
import { WizardActions } from './WizardActions'
import { smsDocumentMatches } from '../../../facades/sms/documents'

export const ApplicationRequirements = ({ application, business, onSaved, onBack }: {
  application: SmsApplication; business: SmsBusiness; onSaved: () => void
  onBack?: () => void
}) => {
  const { t } = useTranslation('sms')
  const [fields, setFields] = useState(application.fields)
  const [documents, setDocuments] = useState(application.documentIds)
  const action = useSmsAction()
  const formId = useId()
  return <Section title={t('applicationDetails')} description={t('dynamicRequirements')}>
    <form id={formId} className="grid gap-5" onSubmit={(event) => {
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
        {requirement.type === 'document' ? <ApplicationDocument application={application} business={business}
          requirement={requirement}
          value={documents.find((id) => business.documents.some((document) =>
            document.id === id && smsDocumentMatches(requirement, document.kind))) ?? ''}
          onChange={(selectedId) => setDocuments((current) => [...current.filter((id) =>
            !business.documents.some((document) => document.id === id
              && smsDocumentMatches(requirement, document.kind))),
          selectedId].filter(Boolean))}
        /> : requirement.type === 'select' ? <Select required={requirement.required}
          value={fields[requirement.key] ?? ''}
          onChange={(event) => setFields({ ...fields, [requirement.key]: event.target.value })}>
          <option value="">{t('selectAnswer')}</option>
          {requirement.options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </Select> : <Input required={requirement.required} type={requirement.type} value={fields[requirement.key] ?? ''}
          onChange={(event) => setFields({ ...fields, [requirement.key]: event.target.value })} />}
      </FormField>)}
      <SmsError error={action.error ? formErrorMessage(action.error, action.error.message) : undefined} />
      <WizardActions busy={action.isPending} onBack={onBack ? () => action.mutate({
        path: 'applications/' + application.id + '/draft',
        body: { fields, documentIds: documents, revision: application.revision },
      }, { onSuccess: onBack }) : undefined}>
        <button type="button" className="admin-button admin-button-secondary" disabled={action.isPending}
          onClick={() => action.mutate({ path: 'applications/' + application.id + '/draft', body: {
            fields, documentIds: documents, revision: application.revision,
          } })}>{t('saveDraft')}</button>
        <button type="submit" form={formId} className="admin-button admin-button-primary" disabled={action.isPending}>
          {t(onBack ? 'next' : 'continue')}
        </button>
      </WizardActions>
    </form>
  </Section>
}
