import { formErrorMessage } from '../../facades/forms/form-errors'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { FormField } from '../../components/shared/FormField'
import { Select } from '../../components/shared/FormControls'
import { Section } from '../../components/shared/PageBody'
import { useSmsAction, useSmsDirectory, useSmsEligibility } from '../../facades/sms/hooks'
import { useIsOrganizationAdmin } from '../../facades/auth/hooks'
import { SmsError, SmsPage, SmsQuery, SmsStatus } from '../../components/features/sms/SmsPage'

export const SmsAddNumberPage = () => {
  const { t } = useTranslation('sms')
  const navigate = useNavigate()
  const directory = useSmsDirectory()
  const canManage = useIsOrganizationAdmin()
  const [businessId, setBusinessId] = useState('')
  const [country, setCountry] = useState('')
  const eligibility = useSmsEligibility(businessId)
  const action = useSmsAction()
  const selected = eligibility.data?.find((row) => row.country === country)
  const blocked = !selected || ['unknown', 'unavailable', 'missing'].includes(selected.state)
  return <SmsPage title={t('addNumber')} back="/admin/phone-numbers" help="help.wizard">
    {!canManage ? <p>{t('adminRequired')}</p> : <SmsQuery query={directory}>{() => <>
      <Section title={t('chooseBusiness')} description={t('chooseBusinessDescription')}>
        <FormField label={t('legalBusiness')}><Select value={businessId} onChange={(event) => {
          setBusinessId(event.target.value); setCountry('')
        }}><option value="">{t('selectBusiness')}</option>
          {directory.data?.businesses.filter((row) => !row.archived).map((row) =>
            <option key={row.id} value={row.id}>{row.name} · {t(`countries.${row.country}`)}</option>)}
        </Select></FormField>
      </Section>
      {businessId && <SmsQuery query={eligibility}>{() => <Section title={t('chooseCountry')}
        description={t('countryExplanation')}>
        <FormField label={t('numberCountry')}><Select value={country} onChange={(event) => setCountry(event.target.value)}>
          <option value="">{t('selectCountry')}</option>
          {eligibility.data?.map((row) => <option key={row.country} value={row.country}>
            {row.name} — {t(`eligibility.${row.state}`)}
          </option>)}
        </Select></FormField>
        {selected && <div className="grid gap-3">
          <div><SmsStatus status={selected.state} /></div>
          <p>{selected.reason}</p>
          <p className="text-sm text-[color:var(--tx2)]">{t('mobileOnly')}</p>
          <a href={selected.source} target="_blank" rel="noreferrer" className="text-sm text-[color:var(--lnk)]">
            {t('countryRequirements')}
          </a>
          {selected.state === 'application' && <p className="text-sm">{t('newApproval')}</p>}
        </div>}
        <SmsError error={action.error ? formErrorMessage(action.error, action.error.message) : undefined} />
        <div><button className="admin-button admin-button-primary" disabled={blocked || action.isPending}
          onClick={() => {
            if (!selected) return
            if (selected.applicationId) {
              const step = selected.state === 'ready' ? 'chooseNumber' : selected.state === 'pending' ? 'review' : 'requirements'
              void navigate('/admin/phone-numbers/applications/' + selected.applicationId + '?step=' + step)
              return
            }
            action.mutate({ path: 'applications', body: { businessId, country } }, {
              onSuccess: (result) => void navigate('/admin/phone-numbers/applications/' + result.id),
            })
          }} type="button">{t(selected?.state === 'ready' ? 'chooseNumber' : selected?.applicationId
            ? 'openApplication' : 'startApplication')}</button></div>
      </Section>}</SmsQuery>}
    </>}</SmsQuery>}
  </SmsPage>
}
