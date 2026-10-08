import { useTranslation } from 'react-i18next'
import type { SmsApplication, SmsBusiness } from '../../../facades/sms/contracts'
import { smsDocumentMatches } from '../../../facades/sms/documents'

/** One evidence summary before submission and in the saved read-only application. */
export const ApplicationSummary = ({ application, business }: {
  application: SmsApplication; business: SmsBusiness
}) => {
  const { t } = useTranslation('sms')
  return <dl className="grid gap-3">
    {application.requirements.filter((requirement) => !requirement.when
      || application.fields[requirement.when.key] === requirement.when.equals).map((requirement) =>
      <div key={requirement.key}><dt className="text-xs text-[color:var(--tx2)]">{requirement.label}</dt>
        <dd>{requirement.type === 'document' ? business.documents.find((document) =>
          smsDocumentMatches(requirement, document.kind) && application.documentIds.includes(document.id))?.name
          : requirement.options.find((option) => option.value === application.fields[requirement.key])?.label
            ?? application.fields[requirement.key]}</dd></div>)}
    {application.contactEmail && <div><dt className="text-xs text-[color:var(--tx2)]">{t('applicationContactEmail')}</dt>
      <dd>{application.contactEmail}</dd></div>}
  </dl>
}
