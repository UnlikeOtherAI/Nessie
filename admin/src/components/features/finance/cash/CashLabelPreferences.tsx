import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FinanceCashLabelCommandSchema, type FinanceCashCategoryKind, type FinanceCashLabel,
  type FinanceCashLabelCommand } from '@nessie/schemas/finance-cash-classification'
import { cashErrorKey } from '../../../../facades/finance-cash/api'
import { submitCashLabel, useCashLabels } from '../../../../facades/finance-cash/classification-api'
import { classificationFilterPath, classificationKindLabels, labelOption } from '../../../../facades/finance-cash/classification-model'
import { useFinancePageAdmission } from '../../../../facades/finance-page-read'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { Button } from '../../../primitives/Button'
import { DataTable, type DataTableColumn } from '../../../shared/DataTable'
import { FormField } from '../../../shared/FormField'
import { Input, Select } from '../../../shared/FormControls'
import { Section } from '../../../shared/PageBody'
import { FinanceReadState } from '../FinanceReadState'

type Group = FinanceCashLabel['group']
type Editor = { group: Group; name: string; kind: FinanceCashCategoryKind; label?: FinanceCashLabel }

export function CashLabelPreferences() {
  const admission = useFinancePageAdmission()
  return <CashLabelInventory key={admission.identity} />
}

export function useCashLabelInventory() {
  const { t } = useTranslation('finance')
  const { t: common } = useTranslation('common')
  const api = useApiClient()
  const open = useOpenRoute()
  const query = useCashLabels()
  const [editor, setEditor] = useState<Editor | null>(null)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const data = query.data
  const canEdit = () => Boolean(data?.write && query.canUse())

  const submit = async (input: unknown) => {
    if (pending.current || !canEdit()) return
    const result = FinanceCashLabelCommandSchema.safeParse(input)
    setSaved(false)
    if (!result.success) { setError('cashLabels.checkName'); return }
    pending.current = true
    setBusy(true)
    setError('')
    try {
      await submitCashLabel(api, result.data, canEdit)
      setEditor(null)
      setSaved(true)
      query.refetch()
    } catch (failure) {
      const code = cashErrorKey(failure)
      setError(code === 'conflict' ? 'cashLabels.labelConflict' : 'cash.' + code)
    } finally { pending.current = false; setBusy(false) }
  }
  const submitEditor = () => {
    if (!editor) return
    const { group, kind, label, name } = editor
    const command: FinanceCashLabelCommand = label ? { action: 'rename', id: label.id, expectedRevision: label.revision, name }
      : { action: 'create', group, name, ...(group === 'category' ? { kind } : {}) }
    void submit(command)
  }
  const start = (group: Group, label?: FinanceCashLabel) => {
    setError('')
    setSaved(false)
    setEditor({ group, label, name: label?.name ?? '', kind: label?.group === 'category' ? label.kind : 'expense' })
  }
  const reload = () => { setEditor(null); setError(''); query.refetch() }

  return { t, common, open, query, editor, setEditor, error, setError, saved, busy, data, canEdit,
    submit, submitEditor, start, reload }
}

function CashLabelInventory() {
  const { t, common, open, query, editor, setEditor, error, setError, saved, busy, data, canEdit,
    submit, submitEditor, start, reload } = useCashLabelInventory()
  if (query.isError) return <FinanceReadState error={query.error} retry={reload} />
  if (!data) return <FinanceReadState />

  return <div className="grid gap-6" data-nessie-private>
    {(['category', 'tag'] as const).map(group => {
      const title = t(group === 'category' ? 'cashLabels.categories' : 'cashLabels.tags')
      const rows = data.labels.filter(label => label.group === group)
      const add = t(group === 'category' ? 'cashLabels.addCategory' : 'cashLabels.addTag')
      const columns: DataTableColumn<FinanceCashLabel>[] = [
        { key: 'name', header: t('cash.name'), render: label => <bdi>{labelOption(label, t).label}</bdi> },
      ]
      if (group === 'category') columns.push({ key: 'kind', header: t('cashLabels.kind'),
        render: label => label.group === 'category' ? t(classificationKindLabels[label.kind]) : null })
      if (data.write) columns.push({ key: 'actions', header: t('cashLabels.actions'), headerSrOnly: true, render: label =>
        <div className="flex flex-wrap gap-2" onClick={event => event.stopPropagation()}>
          <Button disabled={busy || Boolean(editor) || !canEdit()}
            aria-label={t('cashLabels.renameNamed', { name: label.name })} onClick={() => start(group, label)}>{t('cashLabels.rename')}</Button>
          <Button disabled={busy || Boolean(editor) || !canEdit()}
            aria-label={t(label.archived ? 'cashLabels.restoreNamed' : 'cashLabels.archiveNamed', { name: label.name })}
            onClick={() => void submit({ action: label.archived ? 'restore' : 'archive', id: label.id,
              expectedRevision: label.revision })}>{t(label.archived ? 'cashLabels.restore' : 'cashLabels.archive')}</Button>
        </div> })
      return <Section key={group} title={title}
        actions={data.write ? <Button disabled={busy || Boolean(editor) || !canEdit()}
          onClick={() => start(group)}>{add}</Button> : null}>
        {data.write && editor?.group === group ? <form onSubmit={event => { event.preventDefault(); submitEditor() }}>
          <fieldset className="grid gap-3" disabled={busy}>
            <div className="flex flex-wrap gap-3">
              <FormField label={t('cash.name')} required><Input autoFocus required maxLength={100} value={editor.name}
                onChange={event => { setEditor({ ...editor, name: event.target.value }); setError('') }} /></FormField>
              {group === 'category' && !editor.label ? <FormField label={t('cashLabels.kind')} required>
                <Select value={editor.kind}
                  onChange={event => setEditor({ ...editor, kind: event.target.value as FinanceCashCategoryKind })}>
                  {(['expense', 'income', 'transferFee'] as const).map(kind => <option value={kind} key={kind}>
                    {t(classificationKindLabels[kind])}</option>)}
                </Select></FormField> : null}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button disabled={!canEdit()} type="submit" variant="primary">
                {editor.label ? t('cashLabels.saveName') : common('save')}</Button>
              <Button onClick={() => { setEditor(null); setError('') }}>{common('cancel')}</Button>
            </div>
          </fieldset>
        </form> : null}
        <DataTable label={title} rows={rows} rowKey={label => label.id} columns={columns}
          expandable={false} stackBelowSm
          empty={t(group === 'category' ? 'cashLabels.noCategories' : 'cashLabels.noTags')}
          rowActionLabel={label => t('cashLabels.viewTransactions', { name: label.name })}
          onRowClick={label => { if (query.canUse()) void open(classificationFilterPath(label.group, label.id)) }} />
      </Section>
    })}
    {data.labels.length && data.write ? <p className="text-sm text-[color:var(--tx2)]">
      {t('cashLabels.archiveHelp')}</p> : null}
    {error ? <div role="alert"><p>{t(error)}</p>{error === 'cashLabels.labelConflict' ?
      <Button onClick={reload}>{t('cashLabels.reload')}</Button> : null}</div> : null}
    {saved ? <p role="status">{t('cash.saved')}</p> : null}
  </div>
}
