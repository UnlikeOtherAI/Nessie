import { useEffect, useRef, useState } from 'react'
import { ApiClientError } from '@nessie/client-core'
import type { AppCurationFields, AppCurationRecord, AppDetailRecord, CatalogClassification } from '@nessie/schemas'
import { useAppCuration, useApplyAppCuration, useSaveAppCuration } from '../../../facades/apps/curation-hooks'
import { EMPTY_FORM_ERRORS, toFormErrors, type FormErrors } from '../../../facades/forms/form-errors'
import { appText } from '../../../i18n/apps'
import { Skeleton } from '../../primitives/Skeleton'
import { Dialog } from '../../shared/Dialog'
import { CatalogContentCheckDetails } from '../../shared/CatalogContentCheckDetails'
import { FormActions, FormError } from '../../shared/FormActions'
import { FormField } from '../../shared/FormField'
import { Input, Select, Textarea } from '../../shared/FormControls'
import { AppEditFields } from './AppEditFields'
import { APP_CLASSIFICATIONS, appCheckStatus, appClassificationLabel } from './app-curation-view'

type Props = { app: AppDetailRecord; open: boolean; onClose: () => void }
type Form = { fields: AppCurationFields; classification: CatalogClassification; revision: number }
const formOf = (record: AppCurationRecord): Form => ({
  fields: record.candidate?.fields ?? record.fields,
  classification: record.candidate?.classification ?? record.classification, revision: record.revision,
})
const same = (left: unknown, right: unknown): boolean => JSON.stringify(left) === JSON.stringify(right)

/** The durable editor lives on app detail. Live content stays visible until checked changes are applied. */
export const useAppEditor = ({ app, open, onClose }: Props) => {
  const query = useAppCuration(app.id, open && app.canCurate === true)
  const save = useSaveAppCuration(app.id), apply = useApplyAppCuration(app.id)
  const [form, setForm] = useState<Form | null>(null)
  const [errors, setErrors] = useState<FormErrors>(EMPTY_FORM_ERRORS)
  const [conflict, setConflict] = useState(false)
  const [copy, setCopy] = useState<string | null>(null)
  const [revoked, setRevoked] = useState(false)
  const focus = useRef<HTMLInputElement>(null)
  const denied = revoked || query.error instanceof ApiClientError && query.error.status === 403
  useEffect(() => {
    if (!open) { setForm(null); setErrors(EMPTY_FORM_ERRORS); setConflict(false); setCopy(null); setRevoked(false) }
    else if (denied) { setForm(null); setCopy(null); setErrors(EMPTY_FORM_ERRORS) }
    else if (query.data && !form && !query.isFetching) setForm(formOf(query.data))
  }, [open, query.data, query.isFetching, form, denied])
  useEffect(() => { focus.current?.focus() }, [form?.revision])
  const record = query.data
  const saved = record ? formOf(record) : null
  const dirty = form && saved ? !same(form.fields, saved.fields) || form.classification !== saved.classification : false
  const checking = ['pending', 'checking'].includes(record?.candidate?.review?.state ?? '')
  const review = record?.candidate?.review ?? record?.review
  const missingEvidence = app.distribution !== 'builtin'
    && (app.authMethod !== 'none' || app.distribution === 'package' || (app.promptCount ?? 0) > 0)
    || review?.units.some((unit) => unit.criterion === 'integrity.dependencies')
  const busy = save.isPending || apply.isPending
  const field = <K extends keyof AppCurationFields>(key: K, value: AppCurationFields[K]) => {
    if (form) setForm({ ...form, fields: { ...form.fields, [key]: value } })
  }
  const caught = (error: unknown) => {
    if (error instanceof ApiClientError && error.status === 403) {
      setRevoked(true)
    } else if (error instanceof ApiClientError && error.status === 409) {
      setConflict(true)
      setErrors({ fieldErrors: {}, formError: appText('curation.conflict') })
    } else setErrors(toFormErrors(error))
  }
  const submit = async (check: boolean) => {
    if (!form) return
    setErrors(EMPTY_FORM_ERRORS)
    try {
      const next = await save.mutateAsync({ check, fields: { ...form.fields,
        classification: form.classification, revision: form.revision } })
      setForm(formOf(next))
      if (!check && next.candidate?.canApply) {
        await apply.mutateAsync({ candidateId: next.candidate.id, revision: next.revision })
        onClose()
      }
    } catch (error) { caught(error) }
  }
  const applyChanges = async () => {
    if (!record?.candidate || dirty) return
    setErrors(EMPTY_FORM_ERRORS)
    try {
      await apply.mutateAsync({ candidateId: record.candidate.id, revision: record.revision })
      onClose()
    } catch (error) { caught(error) }
  }
  const reload = async () => {
    setCopy(form ? JSON.stringify({ ...form.fields, classification: form.classification }, null, 2) : null)
    const latest = await query.refetch()
    if (latest.data) { setForm(formOf(latest.data)); setConflict(false); setErrors(EMPTY_FORM_ERRORS) }
  }
  const classificationOnly = Boolean(form && record && same(form.fields, record.fields)
    && form.classification !== 'checked')
  const canApply = Boolean(record?.candidate?.canApply && !dirty && !conflict)
  return { query, form, setForm, errors, conflict, copy, focus, denied, record, checking, review, missingEvidence,
    dirty, busy, field, submit, applyChanges, reload, classificationOnly, canApply }
}

export const AppEditDialog = ({ app, open, onClose }: Props) => {
  const { query, form, setForm, errors, conflict, copy, focus, denied, record, checking, review, missingEvidence,
    dirty, busy, field, submit, applyChanges, reload, classificationOnly, canApply,
  } = useAppEditor({ app, open, onClose })
  return (
    <Dialog open={open} onClose={onClose} initialFocusRef={focus} size="lg"
      title={appText('curation.title', { name: app.displayName })}
      footer={<FormActions className="border-t border-[color:var(--line)] py-3">
        <button className="admin-button admin-button-secondary min-h-11" type="button" onClick={onClose}>
          {appText('connect.cancel')}
        </button>
        {!denied && form ? canApply ? (
          <button className="admin-button admin-button-primary min-h-11" disabled={busy} onClick={() => void applyChanges()}
            type="button" data-testid="app-curation-apply">
            {appText(busy ? 'curation.applying' : 'curation.apply')}
          </button>
        ) : (
          <button className="admin-button admin-button-primary min-h-11"
            disabled={busy || conflict || checking && !dirty || !dirty && !record?.candidate}
            onClick={() => void submit(!classificationOnly)} type="button" data-testid="app-curation-save">
            {appText(busy ? 'curation.saving' : classificationOnly ? 'curation.save' : 'curation.saveAndCheck')}
          </button>
        ) : null}
      </FormActions>}
    >
      {denied ? <FormError>{appText('curation.denied')}</FormError> : query.isPending || !form ? (
        query.isError ? <div className="grid gap-3">
          <FormError>{appText('curation.loadError')}</FormError>
          <button className="admin-button admin-button-secondary min-h-11 justify-self-start" type="button"
            onClick={() => void query.refetch()}>{appText('curation.reload')}</button>
        </div> : <Skeleton variant="detail" />
      ) : <div className="grid gap-4" data-testid="app-edit-form">
        <FormField label={appText('curation.name')} required error={errors.fieldErrors.displayName}>
          <Input ref={focus} value={form.fields.displayName} disabled={busy}
            onChange={(event) => field('displayName', event.target.value)} />
        </FormField>
        <FormField label={appText('curation.shortDescription')} error={errors.fieldErrors.shortDescription}>
          <Textarea rows={2} disabled={busy} value={form.fields.shortDescription}
            onChange={(event) => field('shortDescription', event.target.value)} />
        </FormField>
        <FormField label={appText('curation.description')} error={errors.fieldErrors.longDescription}>
          <Textarea rows={3} disabled={busy} value={form.fields.longDescription ?? ''}
            onChange={(event) => field('longDescription', event.target.value || null)} />
        </FormField>
        <FormField label={appText('curation.classificationLabel')} help={appText(`curation.help.${form.classification}`)}>
          <Select disabled={busy} value={form.classification} onChange={(event) => setForm({ ...form,
            classification: event.target.value as CatalogClassification })}>
            {APP_CLASSIFICATIONS.map((value) => (
              <option key={value} value={value}>{appClassificationLabel(value)}</option>
            ))}
          </Select>
        </FormField>
        <div className="text-sm text-[color:var(--tx2)]" role="status" data-testid="app-curation-check-status">
          {appCheckStatus(record?.candidate ?? record!)}
          {missingEvidence || review?.state === 'unavailable' ? <p className="mt-2 leading-5"
            data-testid="app-curation-evidence-help">
            {appText(missingEvidence ? 'curation.incompleteHelp' : 'curation.unavailableHelp')}
          </p> : null}
          <details className="mt-1 text-xs text-[color:var(--tx3)]">
            <summary className="cursor-pointer py-2">{appText('curation.checkHelpTitle')}</summary>
            <p className="pb-2 leading-5">{appText('curation.checkHelp')}</p>
          </details>
        </div>
        <CatalogContentCheckDetails review={review} />
        <AppEditFields fields={form.fields} setField={field} disabled={busy} errors={errors.fieldErrors} />
        <FormError>{errors.formError}</FormError>
        {conflict ? <button className="admin-button admin-button-secondary min-h-11 justify-self-start"
          onClick={() => void reload()} type="button">{appText('curation.reload')}</button> : null}
        {copy ? <details>
          <summary className="cursor-pointer py-3 text-sm">{appText('curation.unsavedCopy')}</summary>
          <Textarea aria-label={appText('curation.unsavedCopy')} readOnly rows={5} value={copy} />
        </details> : null}
      </div>}
    </Dialog>
  )
}
