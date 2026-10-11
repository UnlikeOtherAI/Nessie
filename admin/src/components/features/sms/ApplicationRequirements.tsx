import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useId } from 'react'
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
import type { SmsApplicationDraft } from './application-draft'
import { smsRequirementHint, smsRequirementLabel,
  smsRequirementOptions } from '../../../facades/sms/requirement-display'

export const ApplicationRequirements = ({ application, business, draft, onSaved, onBack }: {
  application: SmsApplication; business: SmsBusiness; onSaved: () => void
  draft: SmsApplicationDraft; onBack?: () => void
}) => {
  const { t } = useTranslation('sms')
  const fields = draft.fields, documents = draft.documentIds
  const action = useSmsAction()
  const formId = useId()
  return <Section title={t('applicationDetails')} description={t('dynamicRequirements')}>
    <form id={formId} className="grid gap-5" onSubmit={(event) => {
      event.preventDefault()
      void draft.run(async (row) => {
        await action.mutateAsync({ path: 'applications/' + row.id + '/save', body: {
          fields: row.fields, documentIds: row.documentIds, revision: row.revision,
        } })
        onSaved()
      }).catch(() => undefined)
    }}>
      {application.issues.length > 0 && <div role="alert" className="grid gap-2 text-[color:var(--danger-text)]">
        {application.issues.map((issue) => <p key={issue.key}>{issue.message}</p>)}
      </div>}
      {application.requirements.filter((requirement) => !requirement.when
        || fields[requirement.when.key] === requirement.when.equals).map((requirement) => <FormField
        key={requirement.key}
        label={smsRequirementLabel(requirement, t)} help={smsRequirementHint(requirement, t)}
        required={requirement.required}
        error={application.issues.find((issue) => issue.key === requirement.key)?.message}>
        {requirement.type === 'document' ? <ApplicationDocument application={application} business={business}
          requirement={requirement} run={draft.run}
          value={documents.find((id) => business.documents.some((document) =>
            document.id === id && smsDocumentMatches(requirement, document.kind))) ?? ''}
          onChange={(selectedId) => draft.setDocumentIds((current) => [...current.filter((id) => id !== selectedId
            && !business.documents.some((document) => document.id === id
              && smsDocumentMatches(requirement, document.kind))),
          selectedId].filter(Boolean))}
        /> : requirement.type === 'select' ? <Select required={requirement.required}
          value={fields[requirement.key] ?? ''}
          onChange={(event) => draft.setField(requirement.key, event.target.value)}>
          <option value="">{t('selectAnswer')}</option>
          {smsRequirementOptions(requirement, t).map((option) => <option key={option.value} value={option.value}>
            {option.label}</option>)}
        </Select> : <Input required={requirement.required} type={requirement.type} value={fields[requirement.key] ?? ''}
          onChange={(event) => draft.setField(requirement.key, event.target.value)} />}
      </FormField>)}
      <p role="status" className="text-xs text-[color:var(--tx2)]">{t(draft.saving ? 'saving'
        : draft.dirty || draft.error ? 'draftOnDevice' : 'draftSaved')}</p>
      <SmsError error={draft.error
        ?? (action.error ? formErrorMessage(action.error, action.error.message) : undefined)} />
      <WizardActions busy={action.isPending || draft.saving} onBack={onBack ? () => {
        void draft.run(async () => onBack()).catch(() => undefined)
      } : undefined}>
        {draft.error && <button type="button" className="admin-button admin-button-secondary" disabled={draft.saving}
          onClick={() => { void draft.run(async (row) => row).catch(() => undefined) }}>{t('retrySave')}</button>}
        <button type="submit" form={formId} className="admin-button admin-button-primary" disabled={action.isPending || draft.saving}>
          {t(onBack ? 'next' : 'continue')}
        </button>
      </WizardActions>
    </form>
  </Section>
}
