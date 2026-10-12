import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Input, Select } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import { useSmsAction, useSmsDirectory } from '../../../facades/sms/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import type { SmsApplication, SmsBusiness } from '../../../facades/sms/contracts'
import { smsDocumentContent, smsDocumentMatches } from '../../../facades/sms/documents'
import { smsReviewEnabled } from '../../../lib/sms-review'
import { SmsError, SmsStatus } from './SmsPage'
import { BusinessAddress, type SmsAddressSuggestion } from './BusinessAddress'
import { draftKey, useDraft } from '../../../navigation/useDraft'
import { z } from 'zod'
import type { SmsApplicationDraft } from './application-draft'
import { smsDocumentLabel, smsDocumentTypeName, smsRequirementHint,
  smsRequirementLabel } from '../../../facades/sms/requirement-display'
import { smsRequirementPrefill } from '../../../facades/sms/requirement-prefill'

const EvidenceDraft = z.object({ kind: z.string(), attributes: z.record(z.string()) })

/**
 * A document the application needs. A ready document of an accepted type is used without asking and shows as
 * one row; the upload form appears only when nothing matches, or after Replace.
 */
export const ApplicationDocument = ({ application, business, requirement, value, onChange, run, fields,
  suggestedAddress, registeredCountry }: {
  application: SmsApplication; business: SmsBusiness; requirement: SmsApplication['requirements'][number]
  value: string; onChange: (id: string) => void; run: SmsApplicationDraft['run']
  /** The application's current answers; a document attribute the application also asks is taken from them. */
  fields: Record<string, string>
  /** The registered office an official register returned, offered when an address must be added. */
  suggestedAddress?: SmsAddressSuggestion
  /** The country the business is registered in, which a new address starts in. */
  registeredCountry?: string
}) => {
  const { t, i18n } = useTranslation('sms')
  const upload = useSmsAction()
  const directory = useSmsDirectory()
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
  const matching = business.documents.filter((document) => smsDocumentMatches(requirement, document.kind))
  const ready = matching.filter((document) => document.status === 'ready')
  const selected = matching.find((document) => document.id === value)
  const firstReady = ready[0]?.id
  const editable = ['draft', 'rejected'].includes(application.status)
  useEffect(() => {
    if (!value && firstReady && editable) onChange(firstReady)
    // Only an empty choice is filled; a person's own choice or Replace is never overridden.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, firstReady, editable])
  const kind = recovery.draft.kind
  const type = requirement.documentTypes.find((row) => row.value === kind)
  // One answer, one input: an attribute that is also one of the application's own fields is never asked twice.
  const answered = (key: string) => application.requirements.some((row) => row.key === key && row.type !== 'document')
  const attributes = Object.fromEntries((type?.fields ?? []).map((field) => [field.key, answered(field.key)
    ? fields[field.key] ?? '' : recovery.draft.attributes[field.key]
      ?? smsRequirementPrefill(field.key, { business, applications: directory.data?.applications ?? [],
        applicationId: application.id }) ?? '']))
  const setAttributes = (values: Record<string, string>) => {
    recovery.setDraft({ kind, attributes: values }); void recovery.flush()
  }
  const complete = type && type.fields.every((field) => !field.required || attributes[field.key]?.trim())
  const save = async () => {
    if (!complete || !type || error) return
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
  const label = smsDocumentLabel(requirement, t, i18n.resolvedLanguage)
  const others = ready.filter((document) => document.id !== value)
  return <div role="group" aria-label={label} className="grid gap-3">
    {selected && !adding ? <div className="flex min-w-0 flex-wrap items-center gap-3">
      <span className="min-w-0 break-words font-medium">{selected.name}</span>
      <SmsStatus status={selected.status} />
      <button type="button" className="admin-button admin-button-secondary"
        onClick={() => setAdding(true)}>{t('replaceDocument')}</button>
      {selected.reason && <p className="basis-full text-sm text-[color:var(--danger-text)]">{selected.reason}</p>}
    </div> : <>
    {others.length > 0 && <Select aria-label={t('selectDocument')} value="" onChange={(event) => {
      if (event.target.value) { onChange(event.target.value); setAdding(false) }
    }}>
      <option value="">{t('selectDocument')}</option>
      {others.map((document) => <option key={document.id} value={document.id}>{document.name}</option>)}
    </Select>}
    {requirement.documentTypes.length > 1 && <FormField label={t('documentType')}>
      <Select value={kind} onChange={(event) => {
        recovery.setDraft({ kind: event.target.value, attributes: {} }); void recovery.flush()
      }}>
        {requirement.documentTypes.map((row) => <option key={row.value} value={row.value}>
          {smsDocumentTypeName(row, t)}</option>)}
      </Select>
    </FormField>}
    <FormField label={t('documentFile')} help={t(smsReviewEnabled ? 'mockUpload' : 'documentFileUnknown')}>
      <Input type="file" accept=".pdf,.jpg,.jpeg,.png" disabled={upload.isPending || reading}
        aria-label={t('uploadFor', { document: label })} onChange={(event) => {
          const chosen = event.target.files?.[0] ?? null
          setFile(chosen)
          setError(chosen && (!['application/pdf', 'image/jpeg', 'image/png'].includes(chosen.type)
            || chosen.size > 5_000_000) ? t(smsReviewEnabled ? 'invalidDocument' : 'liveInvalidDocument') : undefined)
        }} />
    </FormField>
    {type?.fields.filter((field) => field.type === 'address' || !answered(field.key))
      .map((field) => field.type === 'address'
      ? <BusinessAddress key={field.key} application={application} business={business}
        label={smsRequirementLabel(field, t)} suggestion={suggestedAddress}
        defaultCountry={registeredCountry}
        value={attributes[field.key] ?? ''} onChange={(id) => setAttributes({ ...attributes, [field.key]: id })} />
      : <FormField key={field.key} label={smsRequirementLabel(field, t)}
        help={smsRequirementHint(field, t) || undefined}>
        <Input value={attributes[field.key] ?? ''}
          onChange={(event) => setAttributes({ ...attributes, [field.key]: event.target.value })} />
      </FormField>)}
    <div className="flex flex-wrap gap-3">{selected && <button type="button" className="admin-button admin-button-secondary"
      disabled={upload.isPending || reading} onClick={() => setAdding(false)}>{t('cancel')}</button>}
      <button type="button" className="admin-button admin-button-primary"
        disabled={!complete || Boolean(error) || reading || upload.isPending} onClick={() => void save()}>
        {t(file ? 'uploadDocument' : 'saveDocument')}</button></div>
    </>}
    <SmsError error={error ?? (upload.error ? formErrorMessage(upload.error, upload.error.message) : undefined)} />
  </div>
}
