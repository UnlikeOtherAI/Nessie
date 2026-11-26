import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { FINANCE_CASH_PAGE_SIZE, type FinanceCashArea, type FinanceCashRow } from '@nessie/schemas/finance-cash'
import { cashErrorKey, useCashPage } from '../../../../facades/finance-cash/api'
import { cashAreaLabel, cashWorkspaceModel } from '../../../../facades/finance-cash/presentation'
import type { CashAction } from '../../../../facades/finance-cash/form'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useOptionalAuthSession } from '../../../../providers/AuthSessionProvider'
import { downloadAuthedPath } from '../../../../lib/uploads'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { PageBody, PageFooter } from '../../../shared/PageBody'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { FormField } from '../../../shared/FormField'
import { Input } from '../../../shared/FormControls'
import { FinanceDataTable } from '../FinanceDataTable'
import { CashForm } from './CashForm'
import { CashLabelFilters } from './CashLabelFilters'
import { CashLabelPreferences } from './CashLabelPreferences'

type Editor = { action: CashAction; selection?: FinanceCashRow }
export function CashWorkspace({ area }: { area: FinanceCashArea }) {
  const { t, i18n } = useTranslation('finance')
  const [params, setParams] = useSearchParams()
  const rawPage = Number(params.get('page') ?? '1')
  const page = Number.isSafeInteger(rawPage) && rawPage > 0 && rawPage <= 1000000 ? rawPage : 1
  const search = params.get('search') ?? ''
  const since = params.get('since') ?? '', until = params.get('until') ?? ''
  const categoryId = area === 'transactions' ? params.get('categoryId')?.toLowerCase() ?? '' : ''
  const tagId = area === 'transactions' ? params.get('tagId')?.toLowerCase() ?? '' : ''
  const query = useCashPage(area, page, search, { ...(since && { since }), ...(until && { until }),
    ...(categoryId && { categoryId }), ...(tagId && { tagId }) })
  const open = useOpenRoute()
  const session = useOptionalAuthSession()
  const data = query.data
  const model = data && cashWorkspaceModel(data, i18n.language, t)
  const [editor, setEditor] = useState<Editor | null>(null)
  const [selectedId, setSelectedId] = useState('')
  const [status, setStatus] = useState('')
  const selected = data?.rows.find(row => row.id === selectedId)
  const start = (action: CashAction, selection?: FinanceCashRow) => {
    if (query.canUse()) { setEditor({ action, selection }); setStatus('') }
  }
  const update = (key: string, value: string) => {
    const next = new URLSearchParams(params)
    if (key !== 'page') next.delete('page')
    if (value) next.set(key, value); else next.delete(key)
    setSelectedId(''); setParams(next, { replace: true })
  }
  const count = Math.ceil((data?.total ?? 0) / FINANCE_CASH_PAGE_SIZE)
  const rowActions = area === 'receipts' || area === 'reconciliation' && data?.reconcile || area === 'schedules' && data?.write
  const authorized = () => query.canUse() && Boolean(editor &&
    (editor.action === 'import' || editor.action === 'match' ? data?.reconcile : data?.write))
  return <div className="flex h-full min-h-0 min-w-0 flex-col" data-nessie-private>
    <ScreenHeader title={cashAreaLabel(area, t)} onBack={() => { void open('/finance') }}
      actions={!editor ? model?.actions.map((a, index) => ({ id: a.id, label: a.label,
        priority: 100 - index, primary: index === 0,
        onSelect: () => start(a.id as CashAction) })) : []} />
    <PageBody>
      {editor && !query.isError ? <CashForm key={editor.action + (editor.selection?.id ?? '')} action={editor.action}
        selection={editor.selection} preferredCurrency={data?.preferredCurrency ?? null} canUse={authorized}
        onCancel={() => setEditor(null)} onSaved={() => { setEditor(null); setSelectedId(''); setStatus('saved'); query.refetch() }} /> : null}
      {!editor && !query.isError && (area === 'reports' ? <div className="flex flex-wrap gap-3">
            <FormField label={t('cash.from')}><Input type="date" value={since} max={until || undefined}
              onChange={e => update('since', e.target.value)} /></FormField>
            <FormField label={t('cash.to')}><Input type="date" value={until} min={since || undefined}
              onChange={e => update('until', e.target.value)} /></FormField>
          </div> : area !== 'preferences' ? <Input type="search" aria-label={t('cash.search')} placeholder={t('cash.search')}
            value={search} onChange={e => update('search', e.target.value)} /> : null)}
      {!editor && area === 'transactions' ? <CashLabelFilters categoryId={categoryId} tagId={tagId} onChange={update} /> : null}
      {query.isError ? <div><p role="alert">{t('cash.' + cashErrorKey(query.error))}</p>
        <button type="button" className="admin-button admin-button-secondary" onClick={query.refetch}>{t('cash.retry')}</button></div>
        : !data || !model ? <p role="status">{t('cash.loading')}</p> : !editor ? <>
          {area === 'preferences' ? <><p>{t('cash.preferred')}: {data.preferredCurrency || t('cash.none')}</p><CashLabelPreferences /></>
            : <FinanceDataTable model={model.table} onOpen={rowActions ? id => {
              if (query.canUse()) { setSelectedId(id); setStatus('') }
            } : undefined} />}
          {selected ? <div className="grid justify-items-start gap-2"><strong>{selected.title}</strong>
            {area === 'receipts' && selected.filename ? <button type="button" className="admin-button admin-button-secondary"
              onClick={() => { if (query.canUse()) void downloadAuthedPath('/api/finance/cash/receipts/' + selected.id + '/original',
                selected.filename!, session?.token ?? null).catch(() => setStatus('unavailable')) }}>{t('cash.download')}</button> : null}
            {area === 'reconciliation' && data.reconcile ? <button type="button" className="admin-button admin-button-secondary"
              onClick={() => start('match', selected)}>{t('cash.action.' + (selected.entryId ? 'unmatch' : 'match'))}</button> : null}
            {area === 'schedules' && data.write && selected.nextDate ? <div className="flex flex-wrap gap-2">
              {(['postScheduled', 'stopSchedule'] as const).map(a => <button key={a} type="button" className="admin-button admin-button-secondary"
                onClick={() => start(a, selected)}>{t('cash.action.' + a)}</button>)}</div> : null}
          </div> : null}
        </> : null}
      {status ? <p role="status">{t('cash.' + status)}</p> : null}
    </PageBody>
    {!editor && data ? <PageFooter><PaginationFooter page={page - 1} pageSize={FINANCE_CASH_PAGE_SIZE}
      pageCount={count} label="" showPageSize={false} canNext={page < count} canPrevious={page > 1}
      onPageSizeChange={() => undefined} onPageChange={n => update('page', String(n + 1))} /></PageFooter> : null}
  </div>
}
