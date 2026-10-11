import { useIsSuperAdmin } from '../../shared/SuperAdminGate'
import { smsCountryName } from '../../../facades/sms/display'
import { useTranslation } from 'react-i18next'
import { FormField } from '../../shared/FormField'
import { Select } from '../../shared/FormControls'
import { Section } from '../../shared/PageBody'
import { useSmsAction } from '../../../facades/sms/hooks'
import { useTabParam } from '../../../navigation/useTabParam'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import type { SmsApplication, SmsBusiness } from '../../../facades/sms/contracts'
import { SmsError, SmsStatus } from './SmsPage'
import { WizardActions } from './WizardActions'

export const NumberBusinessChoice = ({ country, businesses, applications, applicationId, onStart, onBack }: {
  country: string; businesses: SmsBusiness[]; applications: SmsApplication[]
  applicationId: string | null
  onStart: (id: string, step: string) => void; onBack: () => void
}) => {
  const isOperator = useIsSuperAdmin()
  const { t, i18n } = useTranslation('sms')
  const action = useSmsAction()
  const active = businesses.filter((business) => !business.archived && business.name)
  const approved = applications.filter((row) => row.country === country && row.status === 'approved'
    && active.some((business) => business.id === row.businessId))
  const unfinished = applications.find((row) => row.country === country && row.status === 'draft'
    && businesses.some((business) => business.id === row.businessId && !business.name))
  const defaultBusiness = approved.length === 1 ? approved[0]?.businessId ?? ''
    : active.length === 1 ? active[0]?.id ?? '' : active.length ? '' : unfinished?.businessId ?? 'new'
  const choices = ['', 'new', ...businesses.map((row) => row.id)]
  const [businessId, setBusinessId, namedBusiness] = useTabParam('business', choices, defaultBusiness,
    { clears: ['application'] })
  const choosing = namedBusiness !== null || !businessId
  const business = businesses.find((row) => row.id === businessId)
  const matching = applications.filter((row) => row.country === country
    && (row.businessId === businessId || (businessId === 'new' && row.id === applicationId)))
  const application = matching.find((row) => row.status === 'approved') ?? matching[0]
  const isNew = businessId === 'new' || Boolean(business && !business.name)
  const pending = application && ['pending', 'reviewing', 'provisional', 'expired'].includes(application.status)
  const explanation = application?.status === 'expired' ? isOperator ? 'approvalExpired' : 'approvalExpiredClient'
    : application?.status === 'approved' ? 'reuseApproval' : pending ? 'resumePending'
      : application ? 'resumeDraft' : 'businessNeedsApplication'
  const start = () => {
    if (application) {
      const step = application.status === 'approved' ? 'chooseNumber' : pending ? 'review' : 'requirements'
      onStart(application.id, step)
    } else action.mutate({ path: 'applications', body: { country,
      ...(isNew ? { newBusiness: true } : { businessId }) } }, {
      onSuccess: (result) => { if (result.id) onStart(result.id, 'requirements') },
    })
  }
  if (namedBusiness !== null && !choices.includes(namedBusiness)) return <p>{t('notFound')}</p>
  return <Section title={t(isNew ? 'newBusinessDetails' : choosing ? 'chooseBusiness' : 'useBusiness')}>
    {choosing && <FormField label={t('legalBusiness')}><Select value={businessId}
      onChange={(event) => setBusinessId(event.target.value)}>
      <option value="">{t('selectBusiness')}</option>
      {active.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
      <option value="new">{t('createNewBusiness')}</option>
    </Select></FormField>}
    {isNew ? <p>{t(active.length ? 'newBusinessApplication' : 'firstBusinessApplication')}</p>
      : business && <>
        <p className="font-medium">{business.name}</p>
        {application && <div><SmsStatus status={application.status} /></div>}
        <p>{t(explanation, { country: smsCountryName(country, i18n.resolvedLanguage) })}</p>
      </>}
    <SmsError error={action.error ? formErrorMessage(action.error, action.error.message) : undefined} />
    {!choosing && active.length > 0 && <div><button type="button" className="admin-button admin-button-secondary"
      onClick={() => setBusinessId(active.length === 1 ? 'new' : '')}>{t('differentBusiness')}</button></div>}
    <WizardActions onBack={onBack} busy={action.isPending}>
      <button type="button" className="admin-button admin-button-primary" disabled={!businessId || action.isPending}
        onClick={start}>{t('next')}</button>
    </WizardActions>
  </Section>
}
