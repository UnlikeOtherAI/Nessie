import { smsErrorMessage } from '../../../facades/sms/error-message'
import { useEffect, useId, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { FormField } from '../../shared/FormField'
import { Section } from '../../shared/PageBody'
import { useSmsAction, useSmsDirectory, useSmsRegisterLookup } from '../../../facades/sms/hooks'
import type { SmsApplication, SmsBusiness } from '../../../facades/sms/contracts'
import { SmsError } from './SmsPage'
import { ApplicationDocument } from './ApplicationDocument'
import { WizardActions } from './WizardActions'
import { smsDocumentMatches } from '../../../facades/sms/documents'
import type { SmsApplicationDraft } from './application-draft'
import { smsDocumentLabel, smsRequirementControl } from '../../../facades/sms/requirement-display'
import { smsRegisterLegalFormChoice, smsRequirementPrefill } from '../../../facades/sms/requirement-prefill'
import { RegisteredCountryField, RequirementField } from './RequirementField'

const registrationKeys = ['business_registration_number', 'business_id']

export type RequirementProps = {
  application: SmsApplication; business: SmsBusiness; onSaved: () => void
  draft: SmsApplicationDraft; onBack?: () => void
}

export const useApplicationRequirements = ({ application, business, draft, onSaved }: RequirementProps) => {
  const { t, i18n } = useTranslation('sms')
  const fields = draft.fields, documents = draft.documentIds
  const action = useSmsAction()
  const feedback = useSmsAction()
  const feedbackChecked = useRef(false)
  useEffect(() => {
    if (feedbackChecked.current || application.status !== 'draft' || !application.issues.length) return
    feedbackChecked.current = true
    // Read the saved provider evaluation once on opening, so existing drafts recover its document scope.
    void draft.run(async (row) => feedback.mutateAsync({ path: 'applications/' + row.id + '/refresh' }))
      .catch(() => undefined)
  }, [application.id, application.status, application.issues.length, feedback, draft])
  const directory = useSmsDirectory()
  const formId = useId()
  const registeredCountry = draft.registeredCountry ?? business.country
  // Internal keys are Nessie's answers; the registration authority is answered from the registered country.
  const shown = application.requirements.filter((requirement) => (!requirement.when
    || fields[requirement.when.key] === requirement.when.equals)
    && (!requirement.internal || smsRequirementControl(requirement.key) === 'registeredCountry'))
  // The registration number is checked quietly against the registered country's official register; a match
  // fills the legal name and the legal form and offers the registered office as the business address, all
  // still editable.
  const registrationKey = shown.find((requirement) => registrationKeys.includes(requirement.key))?.key
  const registration = (registrationKey ? fields[registrationKey] ?? '' : '').trim()
  const register = useSmsRegisterLookup(registeredCountry, registration)
  // A name already given for the number the form opened with is the person's, not something to replace.
  const applied = useRef(fields.business_name?.trim() ? registeredCountry + ' ' + registration : '')
  const match = register.match
  useEffect(() => {
    if (!match || applied.current === registeredCountry + ' ' + registration) return
    applied.current = registeredCountry + ' ' + registration
    if (shown.some((requirement) => requirement.key === 'business_name')
      && fields.business_name !== match.legalName) draft.setField('business_name', match.legalName)
    for (const requirement of shown) {
      const choice = smsRegisterLegalFormChoice(requirement, match.legalForm)
      if (choice && fields[requirement.key] !== choice) draft.setField(requirement.key, choice)
    }
    // Keyed on the match alone: the fields it writes must not re-run it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [match])
  const suggestedAddress = match ? { ...match.address, customerName: match.legalName } : undefined
  const issue = (key: string) => application.issues.find((row) => row.key === key)?.message
  // Offer what this business already said, once, into the saved draft, where the person can still change it.
  const prefilled = useRef(false)
  useEffect(() => {
    if (prefilled.current || !directory.data) return
    prefilled.current = true
    for (const requirement of shown) {
      if (requirement.type === 'document' || requirement.internal || fields[requirement.key]?.trim()) continue
      const value = smsRequirementPrefill(requirement.key, { business, applications: directory.data.applications,
        applicationId: application.id })
      if (value) draft.setField(requirement.key, value)
    }
    // Prefill runs once per opened form, from the first directory read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [directory.data])
  const save = () => {
    void draft.run(async (row) => {
      await action.mutateAsync({ path: 'applications/' + row.id + '/save', body: {
        fields: row.fields, documentIds: row.documentIds, revision: row.revision,
        ...(registeredCountry ? { registeredCountry } : {}),
      } })
      onSaved()
    }).catch(() => undefined)
  }
  const document = (requirement: SmsApplication['requirements'][number]) => ({
    application, business, fields, requirement, run: draft.run, suggestedAddress, registeredCountry,
    value: documents.find(id => business.documents.some(entry =>
      entry.id === id && smsDocumentMatches(requirement, entry.kind))) ?? '',
    onChange: (selectedId: string) => draft.setDocumentIds(current => [
      ...current.filter(id => id !== selectedId && !business.documents.some(entry =>
        entry.id === id && smsDocumentMatches(requirement, entry.kind))),
      selectedId,
    ].filter(Boolean)),
  })
  return { t, i18n, action, formId, fields, shown, issue, registeredCountry, registrationKey, register, match,
    save, document }
}

export const ApplicationRequirements = (props: RequirementProps) => {
  const { application, draft, onBack } = props
  const { t, i18n, action, formId, fields, shown, issue, registeredCountry, registrationKey, register, match, save,
    document } = useApplicationRequirements(props)
  return <Section title={t('applicationDetails')}>
    <form id={formId} className="grid gap-5" noValidate onSubmit={(event) => {
      event.preventDefault()
      save()
    }}>
      <SmsError error={draft.error ?? smsErrorMessage(action.error)} />
      {application.issues.some((row) => !shown.some((requirement) => requirement.key === row.key))
        && <div role="alert" className="grid gap-2 text-[color:var(--danger-text)]">
          {application.issues.filter((row) => !shown.some((requirement) => requirement.key === row.key))
            .map((row) => <p key={row.key}>{row.message}</p>)}
        </div>}
      {shown.map((requirement) => requirement.internal ? <RegisteredCountryField key={requirement.key}
        value={registeredCountry} onChange={draft.setRegisteredCountry} error={issue(requirement.key)} />
        : requirement.type === 'document' ? <FormField key={requirement.key}
          label={smsDocumentLabel(requirement, t, i18n.resolvedLanguage)}
          help={requirement.hint || undefined} required={requirement.required} error={issue(requirement.key)}>
          <ApplicationDocument {...document(requirement)} />
        </FormField>
          : <RequirementField key={requirement.key} requirement={requirement} value={fields[requirement.key] ?? ''}
            onChange={(value) => draft.setField(requirement.key, value)} error={issue(requirement.key)}
            check={requirement.key !== registrationKey ? null : register.checking ? 'checking'
              : match ? 'found' : null} />)}
      <p role="status" className="text-xs text-[color:var(--tx2)]">{t(draft.saving ? 'saving'
        : draft.dirty || draft.error ? 'draftOnDevice' : 'draftSaved')}</p>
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
