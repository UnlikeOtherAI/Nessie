import { useEffect, useId, useState } from 'react'
import { z } from 'zod'
import { smsDocumentMatches } from '../../../facades/sms/documents'
import { smsErrorMessage } from '../../../facades/sms/error-message'
import { smsDocumentLabel, smsDocumentTypeName, smsRequirementControl, smsRequirementHint, smsRequirementLabel,
  smsRequirementOptions } from '../../../facades/sms/requirement-display'
import { countryOptions } from '../../../lib/countries'
import type { AdminItem, FormValues } from '../../../lib/native-admin-presentation'
import { smsReviewEnabled } from '../../../lib/sms-review'
import { useApplicationDocument, type DocumentProps } from '../sms/ApplicationDocument'
import { useApplicationRequirements, type RequirementProps } from '../sms/ApplicationRequirements'
import type { AccountFrame } from './AccountSection'
import { AdminContent } from './AdminContent'
import { useSmsErrors } from './NumberRouting'
import { PhoneAddress } from './PhoneAddress'

export function PhoneRequirements({ context, ...frame }: AccountFrame & { context: RequirementProps }) {
  const { application, business, draft, onBack } = context
  const { t, i18n, action, fields, shown, issue, registeredCountry, registrationKey, register, match, save,
    document } = useApplicationRequirements(context)
  const [editing, edit] = useState<string>()
  const [noting, note] = useState(false)
  const errors = useSmsErrors()
  const instance = useId()
  const busy = action.isPending || draft.saving
  const items: AdminItem[] = [...frame.items, { id: 'requirements', kind: 'row', label: t('applicationDetails') },
    ...errors('error', draft.error ?? smsErrorMessage(action.error))]
  for (const problem of application.issues) {
    if (!shown.some(row => row.key === problem.key)) items.push({ id: 'problem-' + problem.key, kind: 'notice',
      tone: 'danger', label: problem.message })
  }
  useEffect(() => {
    for (const row of shown) {
      if (row.type !== 'document') continue
      const props = document(row)
      const ready = business.documents.find(doc => doc.status === 'ready' && smsDocumentMatches(row, doc.kind))
      if (!props.value && ready) props.onChange(ready.id)
    }
  }, [business, document, shown])
  for (const row of shown) {
    const id = instance + '-' + row.key + (row.key === 'business_name' ? match?.legalName ?? '' : '')
    const error = issue(row.key)
    const value = fields[row.key] ?? ''
    const set = (next: string) => draft.setField(row.key, next)
    const label = smsRequirementLabel(row, t)
    const help = smsRequirementHint(row, t)
    if (row.internal) items.push({ id, kind: 'select', label: t('registeredIn'), selected: registeredCountry,
      choices: [{ id: '', label: t('selectCountry'), run: () => draft.setRegisteredCountry('') },
        ...countryOptions(i18n.resolvedLanguage).map(entry => ({ id: entry.code, label: entry.name,
          run: () => draft.setRegisteredCountry(entry.code) }))] })
    else if (row.type === 'document') {
      const chosen = document(row).value
      const doc = business.documents.find(entry => entry.id === chosen)
      items.push({ id, kind: 'row', label: smsDocumentLabel(row, t, i18n.resolvedLanguage),
        detail: [row.hint, doc?.name].filter(Boolean).join('\n'), meta: doc ? t(`status.${doc.status}`) : undefined,
        run: () => edit(row.key) })
    } else if (row.type === 'select') {
      items.push({ id, kind: row.options.length <= 4 ? 'chips' : 'select', selected: value, label,
        choices: [...(row.options.length > 4 ? [{ id: '', label: t('selectAnswer'), run: () => set('') }] : []),
          ...smsRequirementOptions(row, t).map(option => ({ id: option.value, label: option.label,
            run: () => set(option.value) }))] })
      if (help) items.push({ id: id + '-help', kind: 'notice', label: help })
    } else {
      const comment = smsRequirementControl(row.key) === 'note'
      const checking = row.key === registrationKey && (register.checking || match)
      if (comment && !noting && !value) items.push({ id, kind: 'button', label: t('addNote'), run: () => note(true) })
      else items.push({ id, form: id, kind: comment ? 'area' : 'field', value, limit: 2000,
        label: comment ? t('noteForReview') : label, required: row.required,
        detail: comment ? t('noteForReviewHelp') : [help, checking
          && t(register.checking ? 'registerChecking' : 'registerFound')].filter(Boolean).join('\n'),
        run: (input: FormValues) => set(input[id]!) })
    }
    if (error) items.push({ id: id + '-error', kind: 'notice', tone: 'danger', label: error })
  }
  items.push({ id: 'saving', kind: 'notice', label: t(draft.saving ? 'saving'
    : draft.dirty || draft.error ? 'draftOnDevice' : 'draftSaved') })
  if (onBack) items.push({ id: 'back', kind: 'button', label: t('back'), disabled: busy,
    run: () => void draft.run(async () => onBack()).catch(() => undefined) })
  if (draft.error) items.push({ id: 'retry-save', kind: 'button', label: t('retrySave'), disabled: busy,
    run: () => void draft.run(async row => row).catch(() => undefined) })
  items.push({ id: 'next', kind: 'button', primary: true, label: t(onBack ? 'next' : 'continue'), disabled: busy, run: save })
  const current = shown.find(row => row.type === 'document' && row.key === editing)
  if (current) return <Evidence {...frame} items={items} key={current.key} context={document(current)}
    dismiss={() => edit(undefined)} />
  return <AdminContent {...frame} items={items} />
}

const evidence = z.object({
  name: z.string().min(1).max(512), type: z.enum(['image/jpeg', 'image/png', 'application/pdf']),
  size: z.coerce.number().int().min(1).max(5_000_000), data: z.string().max(6_666_668).optional(),
})

function readFile(receipt: unknown) {
  const parsed = evidence.safeParse(receipt)
  if (!parsed.success) return null
  const { name, size, type, data } = parsed.data
  try {
    const bytes = smsReviewEnabled ? new Uint8Array(size) : Uint8Array.from(atob(data ?? ''), c => c.charCodeAt(0))
    if (bytes.length === size) return new File([bytes], name, { type })
  } catch { return null }
  return null
}

function Evidence({ context, dismiss, ...frame }: AccountFrame & { context: DocumentProps; dismiss: () => void }) {
  const { business, application, onChange, requirement, suggestedAddress, registeredCountry } = context
  const { t, label, selected, adding, setAdding, others, kind, choose, type, answered, attributes, setAttributes,
    complete, upload, reading, save, error, invalid: rejected, setError } = useApplicationDocument(context)
  const [picked, mark] = useState(false)
  const [attempt, start] = useState<string>()
  const errors = useSmsErrors()
  const busy = !!attempt || reading || upload.isPending
  const close = () => { if (!busy) dismiss() }
  const items: AdminItem[] = []
  if (selected && !adding) {
    items.push({ id: 'document', kind: 'row', label: selected.name, meta: t(`status.${selected.status}`),
      detail: selected.reason || undefined },
    { id: 'replace', kind: 'button', label: t('replaceDocument'),
      run: () => { mark(false); setAdding(true); setError(undefined) } },
    { id: 'done', kind: 'button', label: t('done'), run: close })
    return <AdminContent {...frame} sheet={{ title: label, items, close }} />
  }
  if (others.length) items.push({ id: 'existing', kind: 'select', label: t('selectDocument'), selected: '',
    choices: others.map(row => ({ id: row.id, label: row.name, run: () => { onChange(row.id); close() } })) })
  if (requirement.documentTypes.length > 1) items.push({ id: 'kind', kind: 'select', selected: kind,
    label: t('documentType'), choices: requirement.documentTypes.map(row => ({
      id: row.value, label: smsDocumentTypeName(row, t), run: () => { if (!busy) choose(row.value) },
    })) })
  const invalid = t(smsReviewEnabled ? 'invalidDocument' : 'liveInvalidDocument')
  items.push({ id: 'file', kind: 'smsEvidence', label: t('uploadFor', { document: label }), checked: smsReviewEnabled,
    detail: t(smsReviewEnabled ? 'mockUpload' : 'documentFileUnknown'), error: invalid, disabled: busy,
    selected: attempt, run: receipt => {
      if (!receipt || typeof receipt !== 'object') return
      if ('picked' in receipt && !attempt) {
        mark(receipt.picked === true)
        setError(receipt.picked === true ? undefined : invalid)
      } else if (attempt && 'attempt' in receipt && attempt === receipt.attempt) {
        start(undefined)
        const file = readFile(receipt)
        if (!file) { mark(false); setError(invalid) }
        else void save(file)
      }
    } })
  for (const field of type?.fields ?? []) {
    if (field.type === 'address' || answered(field.key)) continue
    const id = kind + '-' + field.key
    items.push({ id, form: id, kind: 'field', label: smsRequirementLabel(field, t), disabled: busy,
      detail: smsRequirementHint(field, t) || undefined, value: attributes[field.key] ?? '',
      run: input => setAttributes({ ...attributes, [field.key]: input[id]! }) })
  }
  const tail: AdminItem[] = [...errors('error', error ?? smsErrorMessage(upload.error)),
    { id: 'save', kind: 'button', primary: true, label: t(picked ? 'uploadDocument' : 'saveDocument'),
      disabled: !complete || !!rejected || busy, run: () => picked ? start(crypto.randomUUID()) : void save() },
    { id: 'close', kind: 'button', label: t('cancel'), disabled: busy, run: close }]
  const addresses = type?.fields.filter(field => field.type === 'address').map(field => ({
    application, business, label: smsRequirementLabel(field, t), value: attributes[field.key] ?? '',
    suggestion: suggestedAddress, defaultCountry: registeredCountry,
    onChange: (id: string) => setAttributes({ ...attributes, [field.key]: id }),
  })) ?? []
  if (!addresses.length) return <AdminContent {...frame} sheet={{ title: label, items: [...items, ...tail], close }} />
  return <PhoneAddress title={label} items={items} tail={tail}
    context={addresses[0]!} others={addresses.slice(1)}
    publish={screen => frame.publish({ title: frame.title, items: frame.items,
      sheet: { title: label, items: screen.items, close } })} />
}
