import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { SmsApplication, SmsBusiness } from '../../../facades/sms/contracts'
import { smsDocumentMatches } from '../../../facades/sms/documents'
import { smsCountryName } from '../../../facades/sms/display'
import { smsDocumentLabel, smsNeedsRegisteredCountry, smsRequirementLabel, smsRequirementOptions,
  smsVisibleRequirements } from '../../../facades/sms/requirement-display'

const Item = ({ label, children }: { label: string; children: ReactNode }) => <div className="min-w-0">
  <dt className="text-xs text-[color:var(--tx2)]">{label}</dt><dd className="break-words">{children}</dd></div>

/** One evidence summary before submission and in the saved read-only application. Internal answers never show. */
export const ApplicationSummary = ({ application, business }: {
  application: SmsApplication; business: SmsBusiness
}) => {
  const { t, i18n } = useTranslation('sms')
  return <dl className="grid gap-3">
    {smsNeedsRegisteredCountry(application) && business.country && <Item label={t('registeredIn')}>
      {smsCountryName(business.country, i18n.resolvedLanguage)}</Item>}
    {smsVisibleRequirements(application, application.fields).map((requirement) => {
      const value = application.fields[requirement.key]
      if (requirement.type !== 'document') return value ? <Item key={requirement.key}
        label={smsRequirementLabel(requirement, t)}>
        {smsRequirementOptions(requirement, t).find((option) => option.value === value)?.label ?? value}</Item> : null
      const document = business.documents.find((row) =>
        smsDocumentMatches(requirement, row.kind) && application.documentIds.includes(row.id))
      const addresses = (requirement.documentTypes.find((type) => type.value === document?.kind)?.fields ?? [])
        .filter((field) => field.type === 'address').flatMap((field) => {
          const ids = document?.attributes[field.key]
          return Array.isArray(ids) ? business.addresses.filter((address) => ids.includes(address.id)) : []
        })
      const label = smsDocumentLabel(requirement, t, i18n.resolvedLanguage)
      // A document named for its slot ("Business address") is said once, by the label.
      return <Item key={requirement.key} label={label}>
        {document?.name !== label && document?.name}
        {addresses.map((address) => <p key={address.id} className="text-sm">
          {[address.street, address.city, address.postalCode,
            smsCountryName(address.country, i18n.resolvedLanguage)].filter(Boolean).join(', ')}</p>)}
      </Item>
    })}
    {application.contactEmail && <Item label={t('applicationContactEmail')}>{application.contactEmail}</Item>}
  </dl>
}
