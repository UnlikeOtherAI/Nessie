import { useTranslation } from 'react-i18next'
import { FormField } from '../../components/shared/FormField'
import { Select } from '../../components/shared/FormControls'
import { Section } from '../../components/shared/PageBody'
import { useSmsCountries, useSmsDirectory } from '../../facades/sms/hooks'
import { useIsOrganizationAdmin } from '../../facades/auth/hooks'
import { useTabParam } from '../../navigation/useTabParam'
import { SmsPage, SmsQuery } from '../../components/features/sms/SmsPage'
import { NumberBusinessChoice } from '../../components/features/sms/NumberBusinessChoice'

export const SmsAddNumberPage = () => {
  const { t } = useTranslation('sms')
  const directory = useSmsDirectory()
  const options = useSmsCountries()
  const canManage = useIsOrganizationAdmin()
  const [country, setCountry] = useTabParam('country', ['', ...(options.data?.map((row) => row.country) ?? [])], '',
    { clears: ['business'] })
  const selected = options.data?.find((row) => row.country === country)
  const blocked = selected && ['unknown', 'unavailable'].includes(selected.state)
  return <SmsPage title={t('addNumber')} back="/admin/phone-numbers" help="help.wizard">
    {!canManage ? <p>{t('adminRequired')}</p> : <SmsQuery query={options}>{() => <>
      <Section title={t('chooseCountry')} description={t('countryExplanation')}>
        <FormField label={t('numberCountry')}><Select value={country}
          onChange={(event) => setCountry(event.target.value)}>
          <option value="">{t('selectCountry')}</option>
          {options.data?.map((row) => <option key={row.country} value={row.country}>{t(`countries.${row.country}`)}</option>)}
        </Select></FormField>
        {selected && <>
          <p className="text-sm">{selected.reason}</p>
          <a href={selected.source} target="_blank" rel="noreferrer" className="text-sm text-[color:var(--lnk)]">
            {t('countryRequirements')}
          </a>
        </>}
      </Section>
      {selected && !blocked && <SmsQuery query={directory}>{() => directory.data && <NumberBusinessChoice key={country}
        country={country} businesses={directory.data.businesses} applications={directory.data.applications} />}
      </SmsQuery>}
    </>}</SmsQuery>}
  </SmsPage>
}
