import { smsCountryName } from '../../facades/sms/display'
import { useState } from 'react'
import { Navigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { TabBar } from '../../components/primitives/TabBar'
import { useTabParam } from '../../navigation/useTabParam'
import { useSmsDirectory } from '../../facades/sms/hooks'
import { useIsOrganizationAdmin } from '../../facades/auth/hooks'
import { SmsPage, SmsQuery, SmsStatus } from '../../components/features/sms/SmsPage'
import { ApplicationStep } from '../../components/features/sms/ApplicationStep'
import { SmsAvailability } from '../../components/features/sms/SmsAvailability'
import { useSmsConfigured } from '../../facades/sms/hooks'
import { CancelApplicationDialog, CancelledApplication,
  smsApplicationCancellable } from '../../components/features/sms/ApplicationCancellation'

const steps = ['requirements', 'verification', 'review', 'chooseNumber'] as const

export const SmsApplicationPage = () => {
  const { t, i18n } = useTranslation('sms')
  const { applicationId } = useParams()
  const directory = useSmsDirectory()
  const canManage = useIsOrganizationAdmin()
  const application = directory.data?.applications.find((row) => row.id === applicationId)
  const business = directory.data?.businesses.find((row) => row.id === application?.businessId)
  const visibleSteps = steps.filter((value) => (value !== 'verification' || application?.verification.state !== 'not-required')
    && (value !== 'chooseNumber' || application?.status === 'approved'))
  const [step, setStep] = useTabParam('step', visibleSteps, 'requirements')
  const configured = useSmsConfigured()
  const [cancelling, setCancelling] = useState(false)
  const cancelled = application?.status === 'cancelled'
  const purchasing = application?.status === 'approved' && step === 'chooseNumber'
  if (purchasing && canManage) return <Navigate replace to={'/admin/phone-numbers/new?'
    + new URLSearchParams({ country: application.country, business: application.businessId,
      application: application.id, step: 'chooseNumber' }).toString()} />
  return <SmsPage title={application
    ? [smsCountryName(application.country, i18n.resolvedLanguage), t(`rentalType.${application.numberType}`)].join(' · ') : t('application')}
    back="/admin/phone-numbers?tab=applications" help="numberApplication"
    actions={canManage && application && smsApplicationCancellable(application) ? [{ id: 'cancel-application',
      label: t('cancelApplication'), priority: 2, onSelect: () => setCancelling(true) }] : []}
    tabs={configured && !cancelled ? <TabBar ariaLabel={t('setupSteps')} items={visibleSteps.map((value, index) => ({
      value, label: (index + 1) + '. ' + t(value === 'verification' ? 'verificationTitle' : value),
    }))} value={step} onChange={setStep} /> : undefined}>
    {!canManage ? <p>{t('adminRequired')}</p> : <SmsAvailability audience="organisation">{() =>
      <SmsQuery query={directory} empty={!application || !business}>
      {() => application && business && <>
        <div className="flex flex-wrap items-center gap-3"><SmsStatus status={application.status} />
          <span className="text-sm">{business.name || t('businessDetailsNeeded')} · {smsCountryName(application.country, i18n.resolvedLanguage)}</span></div>
        {cancelled ? <CancelledApplication application={application} business={business} />
          : <ApplicationStep key={application.id} application={application} business={business}
            step={step} onStep={setStep} />}
        <CancelApplicationDialog application={application} open={cancelling} onClose={() => setCancelling(false)} />
      </>}
    </SmsQuery>}</SmsAvailability>}
  </SmsPage>
}
