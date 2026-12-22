import { useIsSuperAdmin } from '../../shared/SuperAdminGate'
import { smsCountryName } from '../../../facades/sms/display'
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Section } from '../../shared/PageBody'
import { FormField } from '../../shared/FormField'
import { Input } from '../../shared/FormControls'
import { useSmsAction } from '../../../facades/sms/hooks'
import type { SmsApplication, SmsBusiness } from '../../../facades/sms/contracts'
import { smsErrorMessage } from '../../../facades/sms/error-message'
import { SmsError, SmsStatus } from './SmsPage'
import { ApplicationRequirements } from './ApplicationRequirements'
import { IdentityVerification } from './IdentityVerification'
import { WizardActions } from './WizardActions'
import { ApplicationSummary } from './ApplicationSummary'
import { smsReviewEnabled } from '../../../lib/sms-review'
import { SmsOperation } from './SmsOperation'
import { draftKey, useDraft } from '../../../hooks/useDraft'
import { z } from 'zod'
import { useSmsApplicationDraft } from './application-draft'

const SubmissionKey = z.object({ signature: z.string(), idempotencyKey: z.string().uuid() }).nullable()

const waiting = ['pending', 'reviewing', 'provisional']

/** While a submitted application is open, ask the provider for its decision once a minute. */
const useReviewPolling = (application: SmsApplication, active: boolean) => {
  const refresh = useSmsAction()
  // The mutation object is new on every render; the timer must survive the directory's own refetches.
  const latest = useRef(refresh.mutate)
  latest.current = refresh.mutate
  const polling = active && waiting.includes(application.status)
  useEffect(() => {
    if (!polling) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') latest.current({ path: 'applications/' + application.id + '/refresh' })
    }, 60_000)
    return () => window.clearInterval(timer)
  }, [polling, application.id])
}

/** One application form, shared by the acquisition wizard and its saved detail. */
export type ApplicationProps = {
  application: SmsApplication; business: SmsBusiness; step: string
  onStep: (step: 'requirements' | 'verification' | 'review' | 'chooseNumber') => void; onBack?: () => void; onDone?: () => void
  /** In Add number an approval moves straight on to choosing the number. */
  inWizard?: boolean
}

export const useApplicationStep = ({ application, business, step, onStep, inWizard = false }: ApplicationProps) => {
  const isOperator = useIsSuperAdmin()
  const { t, i18n } = useTranslation('sms')
  const action = useSmsAction()
  useReviewPolling(application, step === 'review')
  useEffect(() => {
    if (inWizard && step === 'review' && application.status === 'approved') onStep('chooseNumber')
  }, [inWizard, step, application.status, onStep])
  const formId = useId()
  const { t: commonT } = useTranslation('common')
  const [contactEmailError, setContactEmailError] = useState<string | undefined>()
  const contactEmailInput = useRef<HTMLInputElement>(null)
  const draft = useSmsApplicationDraft(application)
  const contactEmail = draft.contactEmail ?? draft.fields.email ?? business.email
  const submission = useDraft<z.infer<typeof SubmissionKey>>(draftKey('sms-submission', application.id), {
    initial: null, revive: (value) => {
      const parsed = SubmissionKey.safeParse(value); return parsed.success ? parsed.data : null
    },
  })
  const editable = ['draft', 'rejected'].includes(application.status)
  const verified = ['not-required', 'verified'].includes(application.verification.state)
  const statusExplanation = application.status === 'expired' ? isOperator ? 'approvalExpired' : 'approvalExpiredClient'
    : application.status === 'approved' ? 'approvalReady' : 'pendingExplanation'
  const reviewTitle = application.status === 'expired' ? 'status.expired' : editable ? 'reviewApplication'
    : application.status === 'approved' ? 'approvalReady' : 'applicationSubmitted'
  const submit = (mismatch: boolean) => {
    if (!editable || !verified || action.isPending || draft.saving) return
    const missing = !contactEmail.trim()
    const invalid = !missing && mismatch
    setContactEmailError(missing ? commonT('required') : invalid ? t('contactEmailInvalid') : undefined)
    if (missing || invalid) return
    void draft.run(async (row) => {
      const signature = JSON.stringify([row.id, row.revision, contactEmail.trim()])
      const held = submission.draft?.signature === signature ? submission.draft
        : { signature, idempotencyKey: crypto.randomUUID() }
      submission.setDraft(held)
      await submission.flush()
      await action.mutateAsync({ path: 'applications/' + row.id + '/submit', body: {
        revision: row.revision, contactEmail: contactEmail.trim(), idempotencyKey: held.idempotencyKey,
      } })
    }).catch(() => undefined)
  }
  return {
    t, i18n, action, formId, contactEmail, contactEmailError, setContactEmailError, contactEmailInput, draft,
    editable, verified, statusExplanation, reviewTitle, submit,
  }
}

export const ApplicationStep = (props: ApplicationProps) => {
  const { application, business, step, onStep, onBack, onDone } = props
  const {
    t, i18n, action, formId, contactEmail, contactEmailError, setContactEmailError, contactEmailInput, draft,
    editable, verified, statusExplanation, reviewTitle, submit,
  } = useApplicationStep(props)
  if (application.operation && ['pending', 'dispatching', 'uncertain'].includes(application.operation.state)) {
    const title = application.operation.state === 'uncertain' ? 'applicationSubmissionUnconfirmed'
      : application.operation.state === 'pending' ? 'applicationSubmissionInterrupted' : 'applicationSubmissionInProgress'
    return <Section title={t(title)}>
      <SmsOperation operation={application.operation} />
      <WizardActions onBack={onBack}>{onDone && <button type="button" className="admin-button admin-button-secondary"
        onClick={onDone}>{t('done')}</button>}</WizardActions>
    </Section>
  }
  if (step === 'requirements') return editable
    ? <ApplicationRequirements key={application.id} application={application} business={business}
      onBack={onBack} draft={draft}
      onSaved={() => onStep(application.verification.state === 'not-required' ? 'review' : 'verification')} />
    : <Section title={t('submittedDetails')}>
      <div><SmsStatus status={application.status} /></div>
      <p>{t(statusExplanation)}</p>
      <ApplicationSummary application={application} business={business} />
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
    <SmsError error={draft.error ?? smsErrorMessage(action.error)} />
    {application.operation && <SmsOperation operation={application.operation} />}
    {editable && <>
      <p>{t('reviewOutcome', { country: smsCountryName(application.country, i18n.resolvedLanguage) })}</p>
      <ApplicationSummary application={{ ...application, contactEmail: null }} business={business} />
      <form id={formId} noValidate onSubmit={(event) => {
        event.preventDefault()
        submit(Boolean(contactEmailInput.current?.validity.typeMismatch))
      }}>
        <FormField error={contactEmailError} label={t('applicationContactEmail')} help={t('applicationContactEmailHelp')} required>
          <Input ref={contactEmailInput} type="email" value={contactEmail}
            onChange={(event) => { draft.setContactEmail(event.target.value); setContactEmailError(undefined) }} />
        </FormField>
      </form>
    </>}
    {application.verification.state !== 'not-required' && application.status !== 'expired' && <div>
      <span className="mr-2 text-sm">{t('verificationTitle')}:</span><SmsStatus status={application.verification.state} />
    </div>}
    {editable && <p role="status" className="text-xs text-[color:var(--tx2)]">{t(draft.saving ? 'saving'
      : draft.dirty || draft.error ? 'draftOnDevice' : 'draftSaved')}</p>}
    {!editable && <p role="status">{t(statusExplanation)}</p>}
    <ol className="grid gap-4">{application.history.map((event, index) => <li key={index}
      className="border-l-2 border-[color:var(--sep)] pl-4"><SmsStatus status={event.status} />
      <p className="mt-1 text-sm">{event.detail}</p><time className="text-xs text-[color:var(--tx2)]">
        {new Date(event.at).toLocaleString()}</time></li>)}</ol>
    <WizardActions onBack={onBack ? () => { void draft.run(async () => onBack()).catch(() => undefined) } : undefined}
      busy={action.isPending || draft.saving}>
      {editable && draft.error && <button type="button" className="admin-button admin-button-secondary"
        disabled={draft.saving} onClick={() => { void draft.run(async (row) => row).catch(() => undefined) }}>{t('retrySave')}</button>}
      {editable ? <button type="submit" form={formId} className="admin-button admin-button-primary"
        disabled={action.isPending || draft.saving || !verified}>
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
