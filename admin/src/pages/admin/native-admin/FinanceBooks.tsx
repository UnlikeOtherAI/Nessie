import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { useLedgerSubmission } from '../../../components/features/finance/general-ledger/LedgerForms'
import { useCashLabelInventory } from '../../../components/features/finance/cash/CashLabelPreferences'
import { useGeneralLedger } from '../../../facades/finance-general-ledger'
import { ledgerRecordForm } from '../../../facades/finance-ledger-presentation'
import { classificationFilterPath, classificationKindLabels, labelOption }
  from '../../../facades/finance-cash/classification-model'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import type { AccountFrame } from './AccountSection'
import { AdminContent } from './AdminContent'
import { pick, textField } from './AdminFields'
import { financeFields, useFinanceReadState } from './FinanceFields'

export function FinanceLedger(frame: AccountFrame) {
  const { t } = useTranslation('finance')
  const { t: common } = useTranslation('common')
  const query = useGeneralLedger()
  const state = useFinanceReadState()
  const [params, setParams] = useSearchParams()
  const editing = params.get('add') === 'account'
  const setEditing = (next: boolean) => setParams(current => {
    const value = new URLSearchParams(current)
    if (next) value.set('add', 'account')
    else value.delete('add')
    return value
  }, { replace: true })
  const [values, setValues] = useState(new Map<string, string>())
  const { data } = query
  const action = data?.book ? 'account' : 'setup'
  const { form } = ledgerRecordForm(action, { values, today: data?.today }, t)
  const { model, save } = useLedgerSubmission({ canUse: query.canUse, onSaved: () => {
    setValues(new Map())
    if (editing) setEditing(false)
    query.refetch()
  } }, form.submitLabel)
  const items = [...frame.items]
  if (!data || !query.canUse()) items.push(...state(query))
  else {
    if (data.book) {
      items.push({ id: 'currency', kind: 'row', label: t('ledger.currency'), detail: data.book.currency },
        { id: 'opens', kind: 'row', label: t('ledger.opensOn'), detail: data.book.opensOn })
      if (data.canWrite && !editing) items.push({ id: 'new', kind: 'button', label: t('ledger.addAccount'),
        run: () => setEditing(true) })
    } else {
      items.push({ id: 'help-setup', kind: 'notice', label: t('ledger.setupHelp') })
      if (!data.canWrite) items.push({ id: 'denied', kind: 'notice', label: t('ledger.errors.denied') })
    }
    if (data.canWrite && (!data.book || editing)) {
      const fields = Object.fromEntries(form.fields.map(field => [field.id, field.value]))
      items.push(...financeFields(action, form.fields, model.action.disabled,
        (id, value) => setValues(old => new Map(old).set(id, value))))
      if (model.notice) items.push({ id: 'notice', kind: 'notice', label: model.notice, tone: 'danger' })
      items.push({ id: 'save', kind: 'button', primary: true, label: model.action.label,
        disabled: model.action.disabled, run: () => void save({ action, ...fields,
          ...action === 'account' ? { code: fields.code?.toUpperCase() } : {} }) })
      if (data.book) items.push({ id: 'cancel', kind: 'button', label: common('cancel'),
        disabled: model.action.disabled, run: () => { setValues(new Map()); setEditing(false) } })
    }
  }
  return <AdminContent {...frame} items={items} />
}

export function FinanceLabels(frame: AccountFrame) {
  const { t, common, open, query, editor, setEditor, error, setError, saved, busy, data, canEdit,
    submit, submitEditor, start, reload } = useCashLabelInventory()
  const state = useFinanceReadState()
  const items = [...frame.items]
  if (!data || !query.canUse()) {
    return <AdminContent {...frame} items={[...items, ...state({ ...query, refetch: reload })]} />
  }
  const notices: AdminItem[] = []
  if (error) notices.push({ id: 'error', kind: 'notice', tone: 'danger', label: t(error) })
  if (error === 'cashLabels.labelConflict') notices.push({ id: 'reload', kind: 'button',
    label: t('cashLabels.reload'), run: reload })
  if (saved) items.push({ id: 'saved', kind: 'notice', tone: 'success', label: t('cash.saved') })
  for (const group of ['category', 'tag'] as const) {
    const category = group === 'category'
    const rows = data.labels.filter(row => row.group === group)
    items.push({ id: group, kind: 'row', label: t(category ? 'cashLabels.categories' : 'cashLabels.tags') })
    if (data.write) items.push({ id: 'new-' + group, kind: 'button', disabled: busy, run: () => start(group),
      label: t(category ? 'cashLabels.addCategory' : 'cashLabels.addTag') })
    if (!rows.length) items.push({ id: 'empty-' + group, kind: 'empty',
      label: t(category ? 'cashLabels.noCategories' : 'cashLabels.noTags') })
    for (const row of rows) items.push({ id: row.id, kind: 'row', label: labelOption(row, t).label,
      detail: row.group === 'category' ? t(classificationKindLabels[row.kind]) : undefined,
      run: () => { if (query.canUse()) void open(classificationFilterPath(row.group, row.id)) },
      choices: busy || !canEdit() ? undefined : [
        { id: 'rename', label: t('cashLabels.renameNamed', { name: row.name }), run: () => start(group, row) },
        { id: 'archive', label: t(row.archived ? 'cashLabels.restoreNamed' : 'cashLabels.archiveNamed',
          { name: row.name }), run: () => void submit({ id: row.id, action: row.archived ? 'restore' : 'archive',
          expectedRevision: row.revision }) },
      ] })
  }
  if (data.labels.length && data.write) items.push({ id: 'archive-help', kind: 'notice',
    label: t('cashLabels.archiveHelp') })
  if (!editor || !data.write) return <AdminContent {...frame} items={[...items, ...notices]} />
  const close = () => { if (!busy) { setEditor(null); setError('') } }
  const category = editor.group === 'category'
  const title = editor.label ? t('cashLabels.renameNamed', { name: editor.label.name })
    : t(category ? 'cashLabels.addCategory' : 'cashLabels.addTag')
  const fields = [textField('label-name', t('cash.name'), editor.name, name => {
    setEditor({ ...editor, name }); setError('')
  }, { limit: 100, required: true, disabled: busy })]
  if (category && !editor.label && !busy) fields.push(pick('label-kind', t('cashLabels.kind'), editor.kind,
    (['expense', 'income', 'transferFee'] as const).map(value => ({ value, label: t(classificationKindLabels[value]) })),
    kind => setEditor({ ...editor, kind })))
  fields.push(...notices, { id: 'submit', kind: 'button', primary: true, disabled: busy || !canEdit(),
    label: editor.label ? t('cashLabels.saveName') : common('save'), run: submitEditor },
  { id: 'cancel', kind: 'button', label: common('cancel'), disabled: busy, run: close })
  return <AdminContent {...frame} items={items} sheet={{ title, items: fields, close }} />
}
