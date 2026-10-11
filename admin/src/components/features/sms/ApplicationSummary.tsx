import { useTranslation } from 'react-i18next'
import type { SmsApplication, SmsBusiness } from '../../../facades/sms/contracts'
import { smsDocumentMatches } from '../../../facades/sms/documents'
import { smsCountryName } from '../../../facades/sms/display'
import { smsRequirementLabel, smsRequirementOptions } from '../../../facades/sms/requirement-display'

/** One evidence summary before submission and in the saved read-only application. */
export const ApplicationSummary = ({ application, business }: {
  application: SmsApplication; business: SmsBusiness
}) => {
  const { t, i18n } = useTranslation('sms')
  return <dl className="grid gap-3">
    {application.requirements.filter((requirement) => !requirement.when
      || application.fields[requirement.when.key] === requirement.when.equals).map((requirement) => {
      const document = requirement.type === 'document' ? business.documents.find((row) =>
        smsDocumentMatches(requirement, row.kind) && application.documentIds.includes(row.id)) : undefined
      const fields = requirement.documentTypes.find((type) => type.value === document?.kind)?.fields ?? []
      return <div key={requirement.key}><dt className="text-xs text-[color:var(--tx2)]">{smsRequirementLabel(requirement, t)}</dt>
        <dd>{requirement.type === 'document' ? document?.name
          : smsRequirementOptions(requirement, t)
            .find((option) => option.value === application.fields[requirement.key])?.label
            ?? application.fields[requirement.key]}
        {document && <dl>{fields.map((field) => {
          const value = document.attributes[field.key]
          const addresses = field.type === 'address' && Array.isArray(value)
            ? business.addresses.filter((address) => value.includes(address.id)) : []
          return <div key={field.key} className="mt-2"><dt className="text-xs text-[color:var(--tx2)]">{smsRequirementLabel(field, t)}</dt>
            <dd>{field.type === 'address' ? addresses.map((address) => <p key={address.id}>
              {[address.customerName, address.street, address.city, address.region, address.postalCode,
                smsCountryName(address.country, i18n.resolvedLanguage)].filter(Boolean).join(', ')}
            </p>) : typeof value === 'string' ? value : null}</dd></div>
        })}</dl>}</dd></div>
    })}
    {application.contactEmail && <div><dt className="text-xs text-[color:var(--tx2)]">{t('applicationContactEmail')}</dt>
      <dd>{application.contactEmail}</dd></div>}
  </dl>
}
