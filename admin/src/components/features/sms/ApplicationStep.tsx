import { smsCountryName } from '../../../facades/sms/display'
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Section } from '../../shared/PageBody'
import { FormField } from '../../shared/FormField'
import { Input } from '../../shared/FormControls'
import { useSmsAction } from '../../../facades/sms/hooks'
import type { SmsApplication, SmsBusiness } from '../../../facades/sms/contracts'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { SmsError, SmsStatus } from './SmsPage'
import { ApplicationRequirements } from './ApplicationRequirements'
import { IdentityVerification } from './IdentityVerification'
import { WizardActions } from './WizardActions'
import { smsDocumentMatches } from '../../../facades/sms/documents'
import { smsReviewEnabled } from '../../../lib/sms-review'
import { SmsOperation } from './SmsOperation'

/** One application form, shared by the acquisition wizard and its saved detail. */
export const ApplicationStep = ({ application, business, step, onStep, onBack, onDone }: {
  application: SmsApplication; business: SmsBusiness; step: string
  onStep: (step: 'requirements' | 'verification' | 'review' | 'chooseNumber') => void; onBack?: () => void; onDone?: () => void
}) => {
  const { t, i18n } = useTranslation('sms')
  const action = useSmsAction()
  const formId = useId()
  const [emailInput, setContactEmail] = useState<string>()
  const contactEmail = emailInput ?? application.contactEmail ?? business.email
  const submission = useRef<{ signature: string; idempotencyKey: string } | null>(null)
  const editable = ['draft', 'rejected'].includes(application.status)
  const verified = ['not-required', 'verified'].includes(application.verification.state)
  const statusExplanation = application.status === 'expired' ? 'approvalExpired'
    : application.status === 'approved' ? 'approvalReady' : 'pendingExplanation'
  const reviewTitle = application.status === 'expired' ? 'status.expired' : editable ? 'reviewApplication'
    : application.status === 'approved' ? 'approvalReady' : 'applicationSubmitted'
  if (application.operation && ['pending', 'dispatching', 'uncertain'].includes(application.operation.state)) {
    return <Section title={t('applicationSubmissionInProgress')}>
      <SmsOperation operation={application.operation} />
      <WizardActions onBack={onBack}>{onDone && <button type="button" className="admin-button admin-button-secondary"
        onClick={onDone}>{t('done')}</button>}</WizardActions>
    </Section>
  }
  if (step === 'requirements') return editable
    ? <ApplicationRequirements key={application.id} application={application} business={business} onBack={onBack}
      onSaved={() => onStep(application.verification.state === 'not-required' ? 'review' : 'verification')} />
    : <Section title={t('submittedDetails')}>
      <div><SmsStatus status={application.status} /></div>
      <p>{t(statusExplanation)}</p>
      <dl className="grid gap-3">{application.requirements.filter((requirement) => !requirement.when
        || application.fields[requirement.when.key] === requirement.when.equals).map((requirement) =>
        <div key={requirement.key}><dt className="text-xs text-[color:var(--tx2)]">{requirement.label}</dt>
          <dd>{requirement.type === 'document' ? business.documents.find((document) =>
            smsDocumentMatches(requirement, document.kind) && application.documentIds.includes(document.id))?.name
            : requirement.options.find((option) => option.value === application.fields[requirement.key])?.label
              ?? application.fields[requirement.key]}</dd></div>)}</dl>
      <WizardActions onBack={onBack}><button type="button" className="admin-button admin-button-primary"
        onClick={() => onStep(application.status === 'approved' ? 'chooseNumber' : 'review')}>
        {t(onBack ? 'next' : application.status === 'approved' ? 'chooseNumber' : 'checkStatus')}
      </button></WizardActions>
    </Section>
  if (step === 'verification') return <>
    <IdentityVerification application={application} />
    <WizardActions onBack={onBack}><button type="button" className="admin-button admin-button-primary"
      disabled={!verified} onClick={() => onStep('review')}>{t(onBack ? 'next' : 'continue')}</button></WizardActions>
  </>
  if (step !== 'review') return null
  return <Section title={t(reviewTitle)}>
    {application.operation && <SmsOperation operation={application.operation} />}
    {editable && <>
      <p>{t('reviewExplanation', { business: business.name, country: smsCountryName(application.country, i18n.resolvedLanguage) })}</p>
      <p>{t('newApproval')}</p>
      <form id={formId} onSubmit={(event) => {
        event.preventDefault()
        const signature = JSON.stringify([application.id, application.revision, contactEmail.trim()])
        if (submission.current?.signature !== signature) submission.current = {
          signature, idempotencyKey: crypto.randomUUID(),
        }
        action.mutate({ path: 'applications/' + application.id + '/submit', body: {
          revision: application.revision, contactEmail: contactEmail.trim(),
          idempotencyKey: submission.current.idempotencyKey,
        } })
      }}>
        <FormField label={t('applicationContactEmail')} help={t('applicationContactEmailHelp')} required>
          <Input type="email" required value={contactEmail} onChange={(event) => setContactEmail(event.target.value)} />
        </FormField>
      </form>
    </>}
    {application.verification.state !== 'not-required' && <div><SmsStatus status={application.verification.state} /></div>}
    <SmsError error={action.error ? formErrorMessage(action.error, action.error.message) : undefined} />
    {!editable && <p role="status">{t(statusExplanation)}</p>}
    <ol className="grid gap-4">{application.history.map((event, index) => <li key={index}
      className="border-l-2 border-[color:var(--sep)] pl-4"><SmsStatus status={event.status} />
      <p className="mt-1 text-sm">{event.detail}</p><time className="text-xs text-[color:var(--tx2)]">
        {new Date(event.at).toLocaleString()}</time></li>)}</ol>
    <WizardActions onBack={onBack} busy={action.isPending}>
      {editable && <button type="button" className="admin-button admin-button-secondary"
        disabled={action.isPending || !contactEmail.trim()} onClick={() => action.mutate({
          path: 'applications/' + application.id + '/draft', body: {
            fields: application.fields, documentIds: application.documentIds,
            revision: application.revision, contactEmail: contactEmail.trim(),
          },
        })}>{t('saveDraft')}</button>}
      {editable ? <button type="submit" form={formId} className="admin-button admin-button-primary"
        disabled={action.isPending || !verified || !contactEmail.trim()}>
        {t(smsReviewEnabled ? 'submitApplication' : 'liveSubmitApplication')}</button>
        : application.status === 'approved' ? <button type="button" className="admin-button admin-button-primary"
          onClick={() => onStep('chooseNumber')}>{t('chooseNumber')}</button>
          : <button type="button" className="admin-button admin-button-secondary" disabled={action.isPending}
            onClick={() => action.mutate({ path: 'applications/' + application.id + '/refresh' })}>{t('checkStatus')}</button>}
      {!editable && onDone && <button type="button" className="admin-button admin-button-primary" onClick={onDone}>
            {t('done')}
          </button>}
    </WizardActions>
  </Section>
}
