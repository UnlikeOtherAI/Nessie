import { useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { FINANCE_EXCHANGE_RATE_PAGE_SIZE, FINANCE_YEAR_MONTH_LENGTHS, FinanceReportingQuerySchema,
  type FinanceConversion, type FinanceExchangeRate, type FinanceReportingCommand,
  type FinanceReportingQuery } from '@nessie/schemas/finance-reporting'
import { useFinancePageAdmission } from '../../../../facades/finance-page-read'
import { cashErrorKey } from '../../../../facades/finance-cash/api'
import { previewReportingConversion, saveReportingPreferences, useReportingPreferences } from '../../../../facades/finance-cash/reporting-api'
import { reportingCommand, reportingConversionInput, reportingConversionResult, reportingFormModel,
  reportingRateTable, reportingRateValues, reportingSettingsValues } from '../../../../facades/finance-cash/reporting-model'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { FinanceDataTable } from '../FinanceDataTable'
import { ReportingForm } from './ReportingForm'

type Values = Record<string, string>
type RateEditor = { values: Values; priorId: string | null }
type Notice = ReturnType<typeof cashErrorKey>

export function useReportingSelection() {
  const [params, setParams] = useSearchParams()
  const parsed = FinanceReportingQuerySchema.safeParse({
    page: params.get('ratePage') ?? '1', from: params.get('rateFrom') ?? undefined,
    to: params.get('rateTo') ?? undefined, date: params.get('rateDate') ?? undefined,
  })
  const selection = parsed.success ? parsed.data : { page: 1 }
  const changePage = (page?: number) => {
    const next = new URLSearchParams(params)
    if (page) next.set('ratePage', String(page))
    else for (const key of ['ratePage', 'rateFrom', 'rateTo', 'rateDate']) next.delete(key)
    setParams(next, { replace: true })
  }
  return { selection, changePage, key: params.toString() }
}

export function CashReportingPreferences() {
  const admission = useFinancePageAdmission()
  const { selection, changePage, key } = useReportingSelection()
  return <ReportingPreferencesContent key={admission.identity + key}
    selection={selection} changePage={changePage} />
}

export function useReportingEditor(selection: FinanceReportingQuery) {
  const { t, i18n } = useTranslation('finance')
  const { t: common } = useTranslation('common')
  const api = useApiClient()
  const query = useReportingPreferences(selection)
  const [saved, setSaved] = useState<'settings' | 'rate'>()
  const [settingsDraft, setSettingsDraft] = useState<{ values: Values; revision: number }>()
  const [rate, setRate] = useState<RateEditor>()
  const [selected, setSelected] = useState('')
  const [preview, setPreview] = useState<Values>(() => ({
    from: selection.from ?? '', to: selection.to ?? '', date: selection.date ?? '', amount: '',
  }))
  const [result, setResult] = useState<{ value: FinanceConversion; canUse: () => boolean }>()
  const [notice, setNotice] = useState<{ form: 'settings' | 'rate' | 'conversion'; text: Notice }>()
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const { data, canUse, refetch } = query
  if (query.isError || !data || !canUse()) return { t, common, query }
  const editing = () => data.canEdit && canUse()
  const settings = data.canEdit && settingsDraft ? settingsDraft.values : reportingSettingsValues(data)
  const activeRow = data.rates.find(row => row.record.id === selected)
  const active = activeRow?.record
  const locale = i18n.language
  const pages = Math.ceil(data.total / FINANCE_EXCHANGE_RATE_PAGE_SIZE)
  const hasFilter = Boolean(selection.from || selection.to || selection.date)
  const baseFields = ['from', 'to', 'date']
  const changeSettings = (id: string, value: string) => {
    setSaved(undefined)
    const values = { ...settings, [id]: value }
    if (id === 'yearStartMonth') {
      const last = FINANCE_YEAR_MONTH_LENGTHS[Number(value) - 1] ?? 31
      if (Number(values.yearStartDay) > last) values.yearStartDay = ''
    }
    setSettingsDraft({ values, revision: settingsDraft?.revision ?? data.settingsRevision })
  }
  const openRate = (prior?: FinanceExchangeRate) => {
    if (!editing()) return
    setSaved(undefined)
    const chosen = prior ?? (selection.from && selection.to && selection.date
      ? { from: selection.from, to: selection.to, date: selection.date } : undefined)
    setRate({ values: reportingRateValues(chosen, prior), priorId: prior?.id ?? null })
    setNotice(undefined)
  }
  const save = async (form: 'settings' | 'rate') => {
    if (!editing() || pending.current) return
    const input = form === 'settings' ? { kind: 'settings' as const, revision: settingsDraft?.revision ?? data.settingsRevision }
      : { kind: 'rate' as const, priorId: rate?.priorId ?? null }
    try {
      pending.current = true
      setBusy(true)
      const command: FinanceReportingCommand = reportingCommand(form === 'settings' ? settings : rate?.values ?? {}, input)
      await saveReportingPreferences(api, command, editing)
      if (form === 'rate') { setRate(undefined); setSelected(''); setResult(undefined) }
      if (form === 'settings') setSettingsDraft(undefined)
      setSaved(form)
      setNotice(undefined)
      refetch()
    } catch (error) {
      setNotice({ form, text: cashErrorKey(error) })
    } finally { pending.current = false; setBusy(false) }
  }
  const convert = async () => {
    if (!canUse() || pending.current) return
    try {
      pending.current = true
      setBusy(true)
      setNotice(undefined)
      setSaved(undefined)
      setResult(undefined)
      const input = reportingConversionInput(preview)
      const value = await previewReportingConversion(api, input, canUse, data.organizationId, data.teamId)
      setResult({ value, canUse })
    } catch (error) {
      if (canUse()) setNotice({ form: 'conversion', text: cashErrorKey(error) })
    } finally { pending.current = false; setBusy(false) }
  }
  return { t, common, query, model: {
    data, canUse, refetch, saved, setSettingsDraft, rate, setRate, setSelected, preview, setPreview,
    result, setResult, notice, setNotice, busy, pending, settings, activeRow, active, locale, pages, hasFilter,
    baseFields, changeSettings, openRate, save, convert } }
}

function ReportingPreferencesContent({ changePage, selection }: {
  changePage: (page?: number) => void
  selection: FinanceReportingQuery
}) {
  const { t, common, query, model } = useReportingEditor(selection)
  if (query.isError) return <div>
    <p role="alert">{t('cash.' + cashErrorKey(query.error))}</p>
    <button type="button" className="admin-button admin-button-secondary" onClick={query.refetch}>{t('cash.retry')}</button>
  </div>
  if (!model) return <p role="status">{t('cash.loading')}</p>
  const { data, canUse, refetch, saved, setSettingsDraft, rate, setRate, setSelected, preview, setPreview,
    result, setResult, notice, setNotice, busy, pending, settings, activeRow, active, locale, pages, hasFilter,
    baseFields, changeSettings, openRate, save, convert } = model
  const message = (form: 'settings' | 'rate' | 'conversion') => notice?.form === form && notice.text
    ? <div className="flex flex-wrap items-center gap-2">
      <p role="alert">{t('cash.' + notice.text)}</p>
      {notice.text === 'conflict' && <button type="button" className="admin-button admin-button-secondary" onClick={() => { setSettingsDraft(undefined); setRate(undefined); setNotice(undefined); refetch() }}>
        {t('reporting.reload')}
      </button>}
    </div> : null
  const empty = t('reporting.choose')
  return <div className="grid gap-6" data-finance-reporting-preferences data-nessie-private>
    {saved && <p role="status">{t(saved === 'settings' ? 'reporting.settingsSaved' : 'reporting.rateSaved')}</p>}
    <section className="grid gap-3">
      <h2 className="text-base font-semibold">{t('reporting.settings')}</h2>
      <p className="text-sm">{t('reporting.yearHelp')}</p>
      <ReportingForm model={reportingFormModel('settings', settings, locale, t)} blank={empty}
        busy={busy} onChange={changeSettings} onSubmit={data.canEdit ? event => { event.preventDefault(); void save('settings') } : undefined}>
        {message('settings')}
      </ReportingForm>
    </section>
    <section className="grid gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-base font-semibold">{t('reporting.rates')}</h2>
        {data.canEdit && !rate && <button type="button" className="admin-button admin-button-secondary" disabled={busy}
          onClick={() => openRate()}>{t('reporting.add')}</button>}
        {hasFilter && <button type="button" className="admin-button admin-button-secondary" onClick={() => changePage()}>
          {t('reporting.showAll')}
        </button>}
      </div>
      <p className="text-sm">{t('reporting.exactHelp')}</p>
      <FinanceDataTable model={reportingRateTable(data, locale, t)} onOpen={id => {
        if (!pending.current && canUse()) { setSelected(id); setRate(undefined); setNotice(undefined) }
      }} openLabel={t('reporting.details')} />
      {pages > 1 && <PaginationFooter page={data.page - 1} pageSize={FINANCE_EXCHANGE_RATE_PAGE_SIZE}
        pageCount={pages} label="" showPageSize={false} canNext={data.page < pages} canPrevious={data.page > 1}
        onPageSizeChange={() => undefined} onPageChange={page => changePage(page + 1)} />}
      {active && !rate && <div className="flex flex-wrap items-center gap-3">
        <p>{t('reporting.selected', { from: active.from, to: active.to, date: active.date, version: active.revision })}</p>
        {data.canEdit && activeRow?.current && <button type="button" className="admin-button admin-button-secondary"
          disabled={busy} onClick={() => openRate(active)}>{t('reporting.correct')}</button>}
        <button type="button" className="admin-button admin-button-secondary"
          disabled={busy} onClick={() => {
            const { from, to, date } = active
            setResult(undefined)
            setPreview(previous => ({ ...previous, from, to, date }))
          }}>
          {t('reporting.useForPreview')}
        </button>
      </div>}
      {rate && data.canEdit && <ReportingForm model={reportingFormModel('rate', rate.values, locale, t)} blank={empty}
        locked={rate.priorId ? baseFields : []} busy={busy} onSubmit={event => { event.preventDefault(); void save('rate') }}
        onChange={(id, value) => setRate({ ...rate, values: { ...rate.values, [id]: value } })}>
        {message('rate')}
        <button type="button" className="admin-button admin-button-secondary justify-self-start" disabled={busy}
          onClick={() => { setRate(undefined); setNotice(undefined) }}>{common('cancel')}</button>
      </ReportingForm>}
    </section>
    <section className="grid gap-3">
      <h2 className="text-base font-semibold">{t('reporting.conversion')}</h2>
      <ReportingForm model={reportingFormModel('conversion', preview, locale, t)} blank={empty}
        busy={busy} onChange={(id, value) => { setPreview({ ...preview, [id]: value }); setResult(undefined) }}
        onSubmit={event => { event.preventDefault(); void convert() }}>
        {message('conversion')}
        {result?.canUse() && <p role="status">{reportingConversionResult(result.value, locale, t)}</p>}
      </ReportingForm>
    </section>
  </div>
}
