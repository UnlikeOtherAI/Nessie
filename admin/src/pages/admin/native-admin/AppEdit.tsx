import { APP_CATEGORIES, type AppDetailRecord } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAppEditor } from '../../../components/features/apps/AppEditDialog'
import { APP_CLASSIFICATIONS, appCheckStatus, appClassificationLabel } from '../../../components/features/apps/app-curation-view'
import { appCategoryText } from '../../../components/features/apps/app-i18n'
import { appText } from '../../../i18n/apps'
import { catalogContentCheckText } from '../../../i18n/catalog-content-check'
import type { AdminItem, FormValues } from '../../../lib/native-admin-presentation'
import type { AccountFrame } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'

export function AppEdit({ frame, app, close }: { frame: AccountFrame; app: AppDetailRecord; close: () => void }) {
  const { t } = useTranslation('common')
  const { state } = useAdminList()
  const [more, expand] = useState(false)
  const [help, explain] = useState(false)
  const [lists, setLists] = useState<Record<string, string>>({})
  const { query, form, setForm, errors, conflict, copy, denied, record, checking, review, missingEvidence,
    dirty, busy, field, submit, applyChanges, reload, classificationOnly, canApply,
  } = useAppEditor({ app, open: true, onClose: close })
  const cancel = () => { if (!busy) close() }
  const items: AdminItem[] = []
  if (denied) items.push({ id: 'denied', kind: 'notice', tone: 'danger', label: appText('curation.denied') })
  else if (!form || !record) items.push(...(state(query, appText('curation.loadError')) ?? [{ id: 'loading', kind: 'loading' as const }]))
  else {
    const text = (key: Exclude<keyof typeof form.fields, 'primaryCategory' | 'categories'>, label: string, area = false) => {
      const id = key + '-' + form.revision
      const value = form.fields[key]
      items.push({ id, kind: area ? 'area' : 'field', label: appText('curation.' + label), form: id,
        value: Array.isArray(value) ? lists[id] ?? value.join(', ') : value ?? '', disabled: busy, error: errors.fieldErrors[key],
        detail: Array.isArray(value) ? appText('curation.commaSeparated') : undefined, required: key === 'displayName',
        run: (values: FormValues) => {
          const entry = values[id] ?? ''
          if (key === 'aliases' || key === 'tags') {
            // Keep the trailing comma while someone starts the next tag.
            setLists(previous => ({ ...previous, [id]: entry }))
            field(key, entry.split(',').map(part => part.trim()).filter(Boolean))
          } else if (key === 'displayName' || key === 'shortDescription' || key === 'description') field(key, entry)
          else field(key, entry || null)
        } })
    }
    text('displayName', 'name')
    text('shortDescription', 'shortDescription', true)
    text('longDescription', 'description', true)
    items.push({ id: 'classification', kind: 'select', label: appText('curation.classificationLabel'),
      selected: form.classification, choices: APP_CLASSIFICATIONS.map(id => ({ id, label: appClassificationLabel(id),
        run: () => { if (!busy) setForm({ ...form, classification: id }) } })) },
    { id: 'status', kind: 'row', label: appCheckStatus(record.candidate ?? record),
      detail: appText('curation.help.' + form.classification) })
    if (missingEvidence || review?.state === 'unavailable') items.push({ id: 'evidence', kind: 'notice',
      label: appText(missingEvidence ? 'curation.incompleteHelp' : 'curation.unavailableHelp') })
    items.push({ id: 'help', kind: 'row', label: appText('curation.checkHelpTitle'),
      detail: help ? appText('curation.checkHelp') : undefined, run: () => explain(!help) })
    if (review && review.state !== 'clean') for (const [index, unit] of review.units.entries()) {
      if (unit.state !== 'clean') items.push({ id: 'issue-' + index, kind: 'row',
        label: unit.path === 'bundle' ? t('catalogueCheck.bundle') : unit.path, detail: catalogContentCheckText(unit.criterion) })
    }
    items.push({ id: 'more', kind: 'switchRow', label: appText('curation.moreDetails'), checked: more, run: () => expand(!more) })
    if (more) {
      items.push({ id: 'category', kind: 'select', label: appText('curation.category'), selected: form.fields.primaryCategory,
        choices: APP_CATEGORIES.map(id => ({ id, label: appCategoryText(id),
          run: () => { if (!busy) field('primaryCategory', id) } })) })
      if (errors.fieldErrors.primaryCategory) items.push({ id: 'category-error', kind: 'notice', tone: 'danger',
        label: errors.fieldErrors.primaryCategory })
      for (const key of ['tags', 'aliases', 'vendor', 'websiteUrl', 'documentationUrl', 'repositoryUrl'] as const) text(key, key)
      text('description', 'agentSummary', true)
    }
    if (errors.formError) items.push({ id: 'error', kind: 'notice', tone: 'danger', label: errors.formError })
    if (conflict) items.push({ id: 'reload', kind: 'button', label: appText('curation.reload'), run: () => void reload() })
    if (copy) items.push({ id: 'backup', kind: 'code', sensitive: true, label: appText('curation.unsavedCopy'),
      value: copy, copy: t('copy'), copied: t('copied') })
    if (canApply) items.push({ id: 'apply', kind: 'button', primary: true, disabled: busy,
      label: appText(busy ? 'curation.applying' : 'curation.apply'), run: () => void applyChanges() })
    else items.push({ id: 'save', kind: 'button', primary: true,
      disabled: busy || conflict || checking && !dirty || !dirty && !record.candidate,
      label: appText(busy ? 'curation.saving' : classificationOnly ? 'curation.save' : 'curation.saveAndCheck'),
      run: () => void submit(!classificationOnly) })
  }
  items.push({ id: 'cancel', kind: 'button', label: appText('connect.cancel'), disabled: busy, run: cancel })
  return <AdminContent {...frame} sheet={{ title: appText('curation.title', { name: app.displayName }), close: cancel, items }} />
}
