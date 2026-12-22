import { useReportingEditor, useReportingSelection }
  from '../../../components/features/finance/cash/CashReportingPreferences'
import { reportingFormModel, reportingRateTable, reportingConversionResult }
  from '../../../facades/finance-cash/reporting-model'
import type { AccountFrame } from './AccountSection'
import { AdminContent } from './AdminContent'
import { financeFields, useFinanceReadState } from './FinanceFields'

export function FinanceReporting(frame: AccountFrame) {
  const { key, selection, changePage } = useReportingSelection()
  return <Editor key={key} frame={frame} selection={selection} changePage={changePage} />
}

function Editor({ frame, selection, changePage }: { frame: AccountFrame } &
  Omit<ReturnType<typeof useReportingSelection>, 'key'>) {
  const state = useFinanceReadState()
  const { t, common, model, query } = useReportingEditor(selection)
  const items = [...frame.items]
  if (!model) return <AdminContent {...frame} items={[...items, ...state(query)]} />
  const { data, canUse, refetch, saved, setSettingsDraft, rate, setRate, setSelected, preview, setPreview,
    result, setResult, notice, setNotice, busy, pending, settings, activeRow, active, locale, pages, hasFilter,
    baseFields, changeSettings, openRate, save, convert } = model
  const addForm = (kind: 'settings' | 'rate' | 'conversion', values: Record<string, string>,
    change: (key: string, value: string) => void) => {
    const form = reportingFormModel(kind, values, locale, t)
    const allowed = kind === 'conversion' || data.canEdit
    const fields = form.fields.map(field => ({ ...field,
      maxLength: field.id === 'source' ? 240 : field.id === 'rate' ? 23 : undefined }))
    items.push(...financeFields(kind, fields, busy || !allowed, change,
      kind === 'rate' && rate?.priorId ? baseFields : []))
    if (notice?.form === kind) {
      items.push({ id: 'error', kind: 'notice', label: t('cash.' + notice.text), tone: 'danger' })
      if (notice.text === 'conflict') items.push({ id: 'reload', kind: 'button', label: t('reporting.reload'),
        run: () => { setSettingsDraft(undefined); setRate(undefined); setNotice(undefined); refetch() } })
    }
    if (allowed) items.push({ id: 'save-' + kind, kind: 'button', label: form.submitLabel, disabled: busy,
      primary: true, run: () => kind === 'conversion' ? void convert() : void save(kind) })
  }
  if (saved) items.push({ id: 'saved', kind: 'notice', tone: 'success',
    label: t(saved === 'settings' ? 'reporting.settingsSaved' : 'reporting.rateSaved') })
  items.push({ id: 'settings', kind: 'row', label: t('reporting.settings'), detail: t('reporting.yearHelp') })
  addForm('settings', settings, changeSettings)
  const table = reportingRateTable(data, locale, t)
  items.push({ id: 'rates', kind: 'row', label: table.title, detail: t('reporting.exactHelp') })
  if (data.canEdit && !rate) items.push({ id: 'add', kind: 'button', label: t('reporting.add'), disabled: busy,
    run: () => openRate() })
  if (hasFilter) items.push({ id: 'all', kind: 'button', label: t('reporting.showAll'), run: () => changePage() })
  if (!table.rows.length) items.push({ id: 'empty', kind: 'empty', label: table.emptyLabel })
  for (const row of table.rows) items.push({ id: row.id, kind: 'row', label: row.cells[0] ?? table.title,
    detail: row.cells.slice(1).map((value, i) => table.columns[i + 1]?.label + ' · ' + value).join('\n'),
    run: () => {
      if (!pending.current && canUse()) { setSelected(row.id); setRate(undefined); setNotice(undefined) }
    } })
  if (pages > 1) items.push({ id: 'pages', kind: 'pager', page: data.page, pageCount: pages,
    previous: data.page > 1 ? () => changePage(data.page - 1) : undefined,
    next: data.page < pages ? () => changePage(data.page + 1) : undefined })
  if (active && !rate) {
    const { from, to, date, revision } = active
    items.push({ id: 'selected', kind: 'row', label: t('reporting.selected', { from, to, date, version: revision }) })
    if (data.canEdit && activeRow?.current) items.push({ id: 'correct', kind: 'button', disabled: busy,
      label: t('reporting.correct'), run: () => openRate(active) })
    items.push({ id: 'use', kind: 'button', disabled: busy, label: t('reporting.useForPreview'),
      run: () => { setResult(undefined); setPreview(old => ({ ...old, from, to, date })) } })
  }
  if (rate && data.canEdit) {
    addForm('rate', rate.values, (key, value) => setRate({ ...rate, values: { ...rate.values, [key]: value } }))
    items.push({ id: 'cancel', kind: 'button', label: common('cancel'), disabled: busy,
      run: () => { setRate(undefined); setNotice(undefined) } })
  }
  items.push({ id: 'conversion', kind: 'row', label: t('reporting.conversion') })
  addForm('conversion', preview, (key, value) => { setPreview({ ...preview, [key]: value }); setResult(undefined) })
  if (result?.canUse()) items.push({ id: 'result', kind: 'notice', label: reportingConversionResult(result.value, locale, t) })
  return <AdminContent {...frame} items={items} />
}
