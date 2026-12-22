import { useTranslation } from 'react-i18next'
import type { SmsApplication, SmsBusiness, SmsEligibility } from '../../../facades/sms/contracts'
import { smsDocumentLabel } from '../../../facades/sms/requirement-display'
import { smsCountryName } from '../../../facades/sms/display'

type Props = {
  country: string; applicant?: SmsBusiness; eligibility: SmsEligibility; approval?: SmsApplication
}

export const useNumberEligibility = ({ country, applicant, eligibility, approval }: Props) => {
  const { t, i18n } = useTranslation('sms')
  const policy = eligibility.addressPolicy
  const docs = eligibility.requirements.filter((row) => row.type === 'document')
  const addressCountries = [applicant?.country, ...(applicant?.addresses ?? [])
    .filter((row) => row.state === 'ready').map((row) => row.country)]
  const abroad = Boolean(applicant?.country && !addressCountries.includes(country))
  const status = approval?.status === 'approved' && approval.validUntil && Date.parse(approval.validUntil) <= Date.now()
    ? 'expired' : approval?.status ?? eligibility.state
  const addressMessage = policy === 'domestic' ? (abroad ? 'needDomesticAddress' : 'domesticAddressRule')
    : policy === 'worldwide' ? (applicant?.country ? 'addressCountryAccepted' : 'worldwideBusinessAddress') : undefined
  return { t, i18n, status, policy, docs, addressMessage }
}

export const NumberEligibility = (props: Props) => {
  const { country, applicant, eligibility } = props
  const { t, i18n, status, policy, docs, addressMessage } = useNumberEligibility(props)
  return <div className="grid gap-2 text-sm" aria-live="polite">
    <p className="font-medium">{t(`status.${status}`)}</p>
    {addressMessage && <p>{t(addressMessage, { country: smsCountryName(
      policy === 'worldwide' && applicant?.country ? applicant.country : country, i18n.resolvedLanguage) })}</p>}
    {policy === 'unknown' && status !== 'approved' && <p>{t('unknownAddressRule')}</p>}
    {policy === 'locality' && <p>{t('areaAddressRequired')}</p>}
    {docs.length > 0 && <details><summary className="cursor-pointer">{t('requirements')}</summary>
      <ul className="mt-2 grid list-disc gap-2 pl-5">{docs.map((row) =>
        <li key={row.key}><strong>{smsDocumentLabel(row, t, i18n.resolvedLanguage) || row.label}</strong>
          {' '}{row.hint}</li>)}</ul>
    </details>}
    <a href={eligibility.source} target="_blank" rel="noreferrer" className="text-[color:var(--lnk)]">
      {t('countryRequirements')}</a>
  </div>
}
