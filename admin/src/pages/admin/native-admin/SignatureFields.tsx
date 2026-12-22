import type { SignatureField } from '@nessie/schemas'
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { useSignatureFieldManager } from '../../../components/features/email-signatures/SignatureFieldsManager'
import type { AccountFrame } from './AccountSection'
import { AdminContent } from './AdminContent'

export function SignatureFields({ fields, ...frame }: AccountFrame & { fields: SignatureField[] }) {
  const { t: common } = useTranslation('common')
  const {
    t, label, setLabel, removing, setRemoving, create, update, remove, drafts, setDrafts,
    actionError, previewKey, taken, add, saveLabel,
  } = useSignatureFieldManager(fields)
  const form = useId()
  const addId = form + '-add-' + fields.length
  const items: AdminItem[] = [...frame.items,
    { id: 'fields', kind: 'row', label: t('fields.title'), detail: t('fields.description') },
    { id: 'fullName', kind: 'row', label: t('fields.builtin.fullName'), meta: '{FULL_NAME}',
      detail: t('fields.builtin.description') },
    { id: 'email', kind: 'row', label: t('fields.builtin.email'), meta: '{EMAIL}',
      detail: t('fields.builtin.emailDescription') },
  ]
  for (const field of fields) {
    const id = form + '-field-' + field.id + '-' + field.label
    const value = drafts[field.id] ?? field.label
    items.push({ id, form: id, kind: 'field', label: t('fields.renameLabel', { label: field.label }),
      detail: '{' + field.key + '}', value, disabled: update.isPending, limit: 120,
      run: input => setDrafts(current => ({ ...current, [field.id]: input[id]! })) })
    if (value !== field.label) items.push({ id: id + '-save', kind: 'button', label: common('save'),
      disabled: update.isPending || !value.trim(), run: () => saveLabel(field) })
    items.push({ id: id + '-remove', kind: 'button', label: t('fields.remove', { label: field.label }),
      danger: true, disabled: update.isPending, run: () => { remove.reset(); setRemoving(field) } })
  }
  const clash = Boolean(label.trim()) && taken.has(previewKey)
  const key = '{' + previewKey + '}'
  items.push({ id: addId, kind: 'field', form: 'add', value: label, limit: 120, disabled: create.isPending,
    label: t('fields.addLabel'), placeholder: t('fields.addPlaceholder'), run: input => setLabel(input[addId]!),
    detail: label.trim() ? t(clash ? 'fields.keyTaken' : 'fields.addPreview', { key }) : t('fields.addHint') },
  { id: 'add', kind: 'button', label: t('fields.add'), run: add, disabled: clash || !label.trim() || create.isPending })
  if (actionError) items.push({ id: 'field-error', kind: 'notice', tone: 'danger', label: actionError })
  if (!removing) return <AdminContent {...frame} items={items} />
  const close = () => { if (!remove.isPending) setRemoving(null) }
  const body: AdminItem[] = [{ id: 'warning', kind: 'notice', tone: 'warning',
    label: t('fields.removeBody', { key: '{' + removing.key + '}' }) }]
  if (remove.isError) body.push({ id: 'error', kind: 'notice', tone: 'danger',
    label: formErrorMessage(remove.error, t('fields.actionError')) })
  body.push({ id: 'remove', kind: 'button', danger: true, label: t('fields.removeConfirm'), disabled: remove.isPending,
    run: () => remove.mutate(removing.id, { onSuccess: () => setRemoving(null) }) },
  { id: 'cancel', kind: 'button', label: t('fields.removeCancel'), disabled: remove.isPending, run: close })
  return <AdminContent {...frame} items={items} sheet={{ title: t('fields.removeTitle', { label: removing.label }),
    items: body, close }} />
}
