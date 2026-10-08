import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Input, Select } from '../../shared/FormControls'
import { useSmsAction } from '../../../facades/sms/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import type { SmsApplication, SmsBusiness } from '../../../facades/sms/contracts'
import { SmsError } from './SmsPage'

export const ApplicationDocument = ({ application, business, kind, label, required, value, onChange }: {
  application: SmsApplication; business: SmsBusiness; kind: string; label: string; required: boolean
  value: string; onChange: (id: string) => void
}) => {
  const { t } = useTranslation('sms')
  const upload = useSmsAction()
  const [error, setError] = useState<string>()
  return <div className="grid gap-3">
    <Select aria-label={label} required={required} value={value} onChange={(event) => onChange(event.target.value)}>
      <option value="">{t('selectDocument')}</option>
      {business.documents.filter((document) => document.kind === kind).map((document) =>
        <option key={document.id} value={document.id} disabled={document.status !== 'ready'}>
          {document.name} · {t(`status.${document.status}`)}
        </option>)}
    </Select>
    <Input type="file" accept=".pdf,.jpg,.jpeg,.png" disabled={upload.isPending}
      aria-label={t('uploadFor', { document: label })} onChange={(event) => {
        const file = event.target.files?.[0]
        if (!file) return
        if (!['application/pdf', 'image/jpeg', 'image/png'].includes(file.type) || file.size > 10 * 1024 * 1024) {
          setError(t('invalidDocument')); return
        }
        setError(undefined)
        upload.mutate({ path: 'applications/' + application.id + '/documents', body: {
          revision: application.revision, name: file.name, kind, size: file.size, type: file.type,
        } }, { onSuccess: (result) => { if (result.id) onChange(result.id) } })
      }} />
    <p className="text-xs text-[color:var(--tx2)]">{t('mockUpload')}</p>
    <SmsError error={error ?? (upload.error ? formErrorMessage(upload.error, upload.error.message) : undefined)} />
  </div>
}
