import { useEffect, useRef, useState } from 'react'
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
import { draftKey, useDraft } from '../../../navigation/useDraft'
import { z } from 'zod'
import type { SmsApplicationDraft } from './application-draft'
import { smsRequirementHint, smsRequirementLabel } from '../../../facades/sms/requirement-display'

const EvidenceDraft = z.object({ kind: z.string(), attributes: z.record(z.string()) })

export const ApplicationDocument = ({ application, business, requirement, value, onChange, run }: {
  application: SmsApplication; business: SmsBusiness; requirement: SmsApplication['requirements'][number]
  value: string; onChange: (id: string) => void; run: SmsApplicationDraft['run']
}) => {
  const { t } = useTranslation('sms')
  const upload = useSmsAction()
  const [error, setError] = useState<string>()
  const [reading, setReading] = useState(false)
  const [adding, setAdding] = useState(false)
  const [file, setFile] = useState<File | null>(null)
  const recovery = useDraft(draftKey('sms-document', application.id + ':' + requirement.key), {
    initial: { kind: requirement.documentTypes[0]?.value ?? '', attributes: {} as Record<string, string> },
    revive: (value) => { const parsed = EvidenceDraft.safeParse(value); return parsed.success ? parsed.data : null },
  })
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  const currentDraft = useRef(recovery.draft)
  currentDraft.current = recovery.draft
  const kind = recovery.draft.kind
  const type = requirement.documentTypes.find((row) => row.value === kind)
  const attributes = Object.fromEntries((type?.fields ?? []).map((field) => [field.key,
    recovery.draft.attributes[field.key] ?? application.fields[field.key]
      ?? (field.key === 'business_name' ? business.name : '')]))
  const setAttributes = (values: Record<string, string>) => {
    recovery.setDraft({ kind, attributes: values }); void recovery.flush()
  }
  const ready = type && type.fields.every((field) => !field.required || attributes[field.key]?.trim())
  const save = async () => {
    if (!ready || !type || error) return
    setReading(true)
    const sentSignature = JSON.stringify(recovery.draft)
    try {
      const values = Object.fromEntries(type.fields.map((field) =>
        [field.key, field.type === 'address' ? [attributes[field.key]].filter(Boolean) : attributes[field.key] ?? '']))
      const bytes = file && !smsReviewEnabled ? await smsDocumentContent(file) : undefined
      if (!mounted.current) return
      await run(async (row) => {
        if (!mounted.current) return
        const common = { revision: row.revision, name: file?.name ?? type.label, kind, attributes: values }
        const body = smsReviewEnabled ? { ...common, size: file?.size ?? 0, type: file?.type ?? null }
          : { ...common, ...(file ? { contentType: file.type, contentBase64: bytes } : {}) }
        const result = await upload.mutateAsync({ path: 'applications/' + row.id + '/documents', body })
        if (!mounted.current || !result.id) return
        onChange(result.id)
        if (JSON.stringify(currentDraft.current) === sentSignature) {
          setAdding(false); setFile(null); recovery.clear()
        } else {
          // The accepted upload owns its sent attributes, not edits made meanwhile.
          setAdding(true)
        }
      })
    } catch {
      if (mounted.current) setError(t('documentReadFailed'))
    } finally { if (mounted.current) setReading(false) }
  }
  return <fieldset aria-label={smsRequirementLabel(requirement, t)} className="grid gap-3">
    <Select aria-label={smsRequirementLabel(requirement, t)} required={requirement.required} value={value}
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
      <Select value={kind} onChange={(event) => {
        recovery.setDraft({ kind: event.target.value, attributes: {} }); void recovery.flush()
      }}>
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
    {type?.fields.filter((field) => field.type === 'address' || !application.fields[field.key])
      .map((field) => field.type === 'address'
      ? <BusinessAddress key={field.key} application={application} business={business}
        label={smsRequirementLabel(field, t)}
        value={attributes[field.key] ?? ''} onChange={(id) => setAttributes({ ...attributes, [field.key]: id })} />
      : <FormField key={field.key} label={smsRequirementLabel(field, t)} help={smsRequirementHint(field, t)}>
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
