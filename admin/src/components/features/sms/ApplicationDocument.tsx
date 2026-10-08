import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Input, Select } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import { useSmsAction } from '../../../facades/sms/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import type { SmsApplication, SmsBusiness } from '../../../facades/sms/contracts'
import { smsDocumentContent, smsDocumentMatches } from '../../../facades/sms/documents'
import { smsReviewEnabled } from '../../../lib/sms-review'
import { SmsError } from './SmsPage'
import { BusinessAddress } from './BusinessAddress'

export const ApplicationDocument = ({ application, business, requirement, value, onChange }: {
  application: SmsApplication; business: SmsBusiness; requirement: SmsApplication['requirements'][number]
  value: string; onChange: (id: string) => void
}) => {
  const { t } = useTranslation('sms')
  const upload = useSmsAction()
  const [error, setError] = useState<string>()
  const [reading, setReading] = useState(false)
  const [adding, setAdding] = useState(false)
  const [file, setFile] = useState<File | null>(null)
  const [kind, setKind] = useState(requirement.documentTypes[0]?.value ?? '')
  const [attributes, setAttributes] = useState<Record<string, string>>({})
  const type = requirement.documentTypes.find((row) => row.value === kind)
  const ready = type && type.fields.every((field) => !field.required || attributes[field.key]?.trim())
  const save = async () => {
    if (!ready || !type || error) return
    setReading(true)
    try {
      const values = Object.fromEntries(type.fields.map((field) =>
        [field.key, field.type === 'address' ? [attributes[field.key]].filter(Boolean) : attributes[field.key] ?? '']))
      const common = { revision: application.revision, name: file?.name ?? type.label, kind, attributes: values }
      const body = smsReviewEnabled ? { ...common, size: file?.size ?? 0, type: file?.type ?? null }
        : { ...common, ...(file ? { contentType: file.type, contentBase64: await smsDocumentContent(file) } : {}) }
      upload.mutate({ path: 'applications/' + application.id + '/documents', body }, {
        onSuccess: (result) => {
          if (result.id) { onChange(result.id); setAdding(false); setFile(null); setAttributes({}) }
        },
      })
    } catch { setError(t('documentReadFailed')) } finally { setReading(false) }
  }
  return <fieldset aria-label={requirement.label} className="grid gap-3">
    <Select aria-label={requirement.label} required={requirement.required} value={value}
      onChange={(event) => onChange(event.target.value)}>
      <option value="">{t('selectDocument')}</option>
      {business.documents.filter((document) => smsDocumentMatches(requirement, document.kind)).map((document) =>
        <option key={document.id} value={document.id} disabled={document.status !== 'ready'}>
          {document.name} · {t(`status.${document.status}`)}
        </option>)}
    </Select>
    {value && !adding ? <div><button type="button" className="admin-button admin-button-secondary"
      onClick={() => setAdding(true)}>{t('newEvidenceFor', { document: requirement.label })}</button></div> : <>
    <p className="font-medium">{t('newEvidenceFor', { document: requirement.label })}</p>
    {requirement.documentTypes.length > 1 && <FormField label={t('documentType')}>
      <Select value={kind} onChange={(event) => { setKind(event.target.value); setAttributes({}) }}>
        {requirement.documentTypes.map((row) => <option key={row.value} value={row.value}>{row.label}</option>)}
      </Select>
    </FormField>}
    <FormField label={t('documentFile')} help={t('documentFileUnknown')}>
      <Input type="file" accept=".pdf,.jpg,.jpeg,.png" disabled={upload.isPending || reading}
        aria-label={t('uploadFor', { document: requirement.label })} onChange={(event) => {
          const selected = event.target.files?.[0] ?? null
          setFile(selected)
          setError(selected && (!['application/pdf', 'image/jpeg', 'image/png'].includes(selected.type)
            || selected.size > 5_000_000) ? t(smsReviewEnabled ? 'invalidDocument' : 'liveInvalidDocument') : undefined)
        }} />
    </FormField>
    <p className="text-xs text-[color:var(--tx2)]">{t(smsReviewEnabled ? 'mockUpload' : 'documentUploadExplanation')}</p>
    {type?.fields.map((field) => field.type === 'address'
      ? <BusinessAddress key={field.key} application={application} business={business} label={field.label}
        value={attributes[field.key] ?? ''} onChange={(id) => setAttributes({ ...attributes, [field.key]: id })} />
      : <FormField key={field.key} label={field.label} help={field.hint}>
        <Input value={attributes[field.key] ?? ''}
          onChange={(event) => setAttributes({ ...attributes, [field.key]: event.target.value })} />
      </FormField>)}
    <div className="flex flex-wrap gap-3">{value && <button type="button" className="admin-button admin-button-secondary"
      disabled={upload.isPending || reading} onClick={() => setAdding(false)}>{t('cancel')}</button>}
      <button type="button" className="admin-button admin-button-primary"
        disabled={!ready || Boolean(error) || reading || upload.isPending} onClick={() => void save()}>
        {t('addDocument')}</button></div>
    </>}
    <SmsError error={error ?? (upload.error ? formErrorMessage(upload.error, upload.error.message) : undefined)} />
  </fieldset>
}
