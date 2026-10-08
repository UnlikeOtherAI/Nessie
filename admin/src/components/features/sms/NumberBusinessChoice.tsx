import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { FormField } from '../../shared/FormField'
import { Select } from '../../shared/FormControls'
import { Section } from '../../shared/PageBody'
import { useSmsAction } from '../../../facades/sms/hooks'
import { useTabParam } from '../../../navigation/useTabParam'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import type { SmsApplication, SmsBusiness } from '../../../facades/sms/contracts'
import { SmsError, SmsStatus } from './SmsPage'

export const NumberBusinessChoice = ({ country, businesses, applications }: {
  country: string; businesses: SmsBusiness[]; applications: SmsApplication[]
}) => {
  const { t } = useTranslation('sms')
  const navigate = useNavigate()
  const action = useSmsAction()
  const active = businesses.filter((business) => !business.archived && business.name)
  const approved = applications.filter((row) => row.country === country && row.status === 'approved'
    && active.some((business) => business.id === row.businessId))
  const unfinished = applications.find((row) => row.country === country && row.status === 'draft'
    && businesses.some((business) => business.id === row.businessId && !business.name))
  const defaultBusiness = approved.length === 1 ? approved[0]?.businessId ?? ''
    : active.length === 1 ? active[0]?.id ?? '' : active.length ? '' : unfinished?.businessId ?? 'new'
  const choices = ['', 'new', ...businesses.map((row) => row.id)]
  const [businessId, setBusinessId, namedBusiness] = useTabParam('business', choices, defaultBusiness)
  const choosing = namedBusiness !== null || !businessId
  const business = businesses.find((row) => row.id === businessId)
  const matching = applications.filter((row) => row.country === country && row.businessId === businessId)
  const application = matching.find((row) => row.status === 'approved') ?? matching[0]
  const isNew = businessId === 'new' || Boolean(business && !business.name)
  const pending = application && ['pending', 'reviewing'].includes(application.status)
  const start = () => {
    if (application) {
      const step = application.status === 'approved' ? 'chooseNumber' : pending ? 'review' : 'requirements'
      void navigate('/admin/phone-numbers/applications/' + application.id + '?step=' + step)
    } else action.mutate({ path: 'applications', body: { country, businessId: isNew ? undefined : businessId,
      newBusiness: isNew } }, { onSuccess: (result) => void navigate('/admin/phone-numbers/applications/' + result.id) })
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
        <p>{t(application?.status === 'approved' ? 'reuseApproval' : pending ? 'resumePending'
          : application ? 'resumeDraft' : 'businessNeedsApplication', { country: t(`countries.${country}`) })}</p>
      </>}
    <SmsError error={action.error ? formErrorMessage(action.error, action.error.message) : undefined} />
    <div className="flex flex-wrap gap-3">
      <button type="button" className="admin-button admin-button-primary" disabled={!businessId || action.isPending}
        onClick={start}>{t(application?.status === 'approved' ? 'useThisBusiness' : pending ? 'openApplication'
          : application ? 'continueApplication' : 'continue')}</button>
      {!choosing && active.length > 0 && <button type="button" className="admin-button admin-button-secondary"
        onClick={() => setBusinessId(active.length === 1 ? 'new' : '')}>
        {t('differentBusiness')}
      </button>}
    </div>
  </Section>
}
