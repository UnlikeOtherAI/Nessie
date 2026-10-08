import { formErrorMessage } from '../../facades/forms/form-errors'
import { useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { TabBar } from '../../components/primitives/TabBar'
import { Section } from '../../components/shared/PageBody'
import { useTabParam } from '../../navigation/useTabParam'
import { useSmsAction, useSmsDirectory } from '../../facades/sms/hooks'
import { useIsOrganizationAdmin } from '../../facades/auth/hooks'
import { SmsError, SmsPage, SmsQuery, SmsStatus } from '../../components/features/sms/SmsPage'
import { ApplicationRequirements } from '../../components/features/sms/ApplicationRequirements'
import { IdentityVerification } from '../../components/features/sms/IdentityVerification'
import { NumberPurchase } from '../../components/features/sms/NumberPurchase'

const steps = ['requirements', 'verification', 'review', 'chooseNumber'] as const

export const SmsApplicationPage = () => {
  const { t } = useTranslation('sms')
  const { applicationId } = useParams()
  const directory = useSmsDirectory()
  const canManage = useIsOrganizationAdmin()
  const application = directory.data?.applications.find((row) => row.id === applicationId)
  const business = directory.data?.businesses.find((row) => row.id === application?.businessId)
  const visibleSteps = steps.filter((value) => (value !== 'verification' || application?.verification.state !== 'not-required')
    && (value !== 'chooseNumber' || application?.status === 'approved'))
  const [step, setStep] = useTabParam('step', visibleSteps, 'requirements')
  const action = useSmsAction()
  const editable = application && ['draft', 'rejected', 'expired'].includes(application.status)
  const purchasing = application?.status === 'approved' && step === 'chooseNumber'
  return <SmsPage title={purchasing ? t('chooseNumber') : application
    ? t('applicationTitle', { country: t(`countries.${application.country}`) }) : t('application')}
    back={purchasing ? '/admin/phone-numbers' : '/admin/phone-numbers?tab=applications'} help="help.wizard"
    tabs={!purchasing && <TabBar ariaLabel={t('setupSteps')} items={visibleSteps.map((value, index) => ({
      value, label: (index + 1) + '. ' + t(value === 'verification' ? 'verificationTitle' : value),
    }))} value={step} onChange={setStep} />}>
    {!canManage ? <p>{t('adminRequired')}</p> : <SmsQuery query={directory} empty={!application || !business}>
      {() => application && business && <>
        <div className="flex flex-wrap items-center gap-3"><SmsStatus status={application.status} />
          <span className="text-sm">{business.name || t('businessDetailsNeeded')} · {t(`countries.${application.country}`)}</span></div>
        {step === 'requirements' && (editable ? <>
          <ApplicationRequirements key={application.id} application={application} business={business}
            onSaved={() => setStep(application.verification.state === 'not-required' ? 'review' : 'verification')} />
        </> : <Section title={t('submittedDetails')}>
          <dl className="grid gap-3">{application.requirements.filter((requirement) => !requirement.when
            || application.fields[requirement.when.key] === requirement.when.equals).map((requirement) =>
            <div key={requirement.key}><dt className="text-xs text-[color:var(--tx2)]">{requirement.label}</dt>
              <dd>{requirement.type === 'document' ? business.documents.find((document) =>
                document.kind === requirement.key && application.documentIds.includes(document.id))?.name
                : requirement.options.find((option) => option.value === application.fields[requirement.key])?.label
                  ?? application.fields[requirement.key]}</dd></div>)}</dl>
          <p>{t(application.status === 'approved' ? 'approvalReady' : 'pendingExplanation')}</p>
          <div><button type="button" className="admin-button admin-button-primary"
            onClick={() => setStep(application.status === 'approved' ? 'chooseNumber' : 'review')}>
            {t(application.status === 'approved' ? 'chooseNumber' : 'checkStatus')}
          </button></div>
        </Section>)}
        {step === 'verification' && <>
          <IdentityVerification application={application} />
          <div><button type="button" className="admin-button admin-button-primary"
            disabled={!['not-required', 'verified'].includes(application.verification.state)}
            onClick={() => setStep('review')}>{t('continue')}</button></div>
        </>}
        {step === 'review' && <Section title={t('reviewApplication')}>
          <p>{t('reviewExplanation', { business: business.name, country: t(`countries.${application.country}`) })}</p>
          <p>{t('newApproval')}</p>
          <div><SmsStatus status={application.verification.state} /></div>
          <SmsError error={action.error ? formErrorMessage(action.error, action.error.message) : undefined} />
          {editable ? <div><button type="button" className="admin-button admin-button-primary"
            disabled={action.isPending || !['not-required', 'verified'].includes(application.verification.state)}
            onClick={() => action.mutate({ path: 'applications/' + application.id + '/submit',
              body: { revision: application.revision } })}>{t('submitApplication')}</button></div>
            : <p role="status">{t(application.status === 'approved' ? 'approvalReady' : 'pendingExplanation')}</p>}
          {application.status === 'approved' && <div><button type="button" className="admin-button admin-button-primary"
            onClick={() => setStep('chooseNumber')}>{t('chooseNumber')}</button></div>}
          <ol className="grid gap-4">{application.history.map((event, index) => <li key={index}
            className="border-l-2 border-[color:var(--sep)] pl-4"><SmsStatus status={event.status} />
            <p className="mt-1 text-sm">{event.detail}</p><time className="text-xs text-[color:var(--tx2)]">
              {new Date(event.at).toLocaleString()}</time></li>)}</ol>
        </Section>}
        {step === 'chooseNumber' && <NumberPurchase application={application} />}
      </>}
    </SmsQuery>}
  </SmsPage>
}
