import { FinanceFilterHeader } from '../FinanceFilterHeader'
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { FINANCE_CASH_PAGE_SIZE, type FinanceCashRow } from '@nessie/schemas/finance-cash'
import { cashErrorKey, useCashPage } from '../../../../facades/finance-cash/api'
import type { CashAction } from '../../../../facades/finance-cash/form'
import { cashAreaLabel } from '../../../../facades/finance-cash/presentation'
import { cashSchedulePath, scheduleDetailModel, scheduleInventoryModel } from '../../../../facades/finance-cash/schedule-presentation'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { PageBody, PageFooter, Section } from '../../../shared/PageBody'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { Input } from '../../../shared/FormControls'
import { FinanceDataTable } from '../FinanceDataTable'
import { CashForm } from './CashForm'
import { CashScheduleProposals } from './CashScheduleProposals'

const id = z.string().uuid()

export function CashSchedules({ recordId }: { recordId?: string }) {
  const { t, i18n } = useTranslation('finance')
  const [params, setParams] = useSearchParams()
  const open = useOpenRoute()
  const rawPage = Number(params.get('page') ?? '1')
  const page = Number.isSafeInteger(rawPage) && rawPage > 0 && rawPage <= 1000000 ? rawPage : 1
  const search = recordId ? '' : (params.get('search') ?? '').slice(0, 160)
  const accountId = id.safeParse(params.get('account')).data
  const proposalId = id.safeParse(params.get('proposal')).data?.toLowerCase()
  const valid = !recordId || id.safeParse(recordId).success
  const query = useCashPage('schedules', page, search, recordId ? { scheduleId: recordId } : accountId ? { accountId } : {}, valid)
  const data = query.data
  const filtered = Boolean(search || accountId)
  const inventory = data && !recordId ? scheduleInventoryModel(data, i18n.language, t, filtered) : null
  const detail = data && recordId ? scheduleDetailModel(data, i18n.language, t) : null
  const [editor, setEditor] = useState<{ action: CashAction; selection?: FinanceCashRow } | null>(null)
  const [saved, setSaved] = useState(false)
  const authorise = () => query.canUse() && data?.write === true
  const count = Math.ceil((data?.scheduleHistory?.total ?? data?.total ?? 0) / FINANCE_CASH_PAGE_SIZE)
  const changeParam = (key: string, value: string) => {
    const next = new URLSearchParams(params)
    if (key === 'search') next.delete('page')
    if (value) next.set(key, value)
    else next.delete(key)
    setParams(next, { replace: true })
  }
  const actions = detail?.actions ?? inventory?.actions ?? []
  const closeEditor = () => { setEditor(null); query.refetch() }
  const openTransaction = (date: string) => {
    const path = detail?.transactionPaths[date]
    if (path && query.canUse()) void open(path)
  }
  return <div className="flex h-full min-h-0 min-w-0 flex-col" data-nessie-private data-finance-live="cash-schedules">
    <FinanceFilterHeader count={[search, accountId].filter(Boolean).length} onClear={() => {
        const next = new URLSearchParams(params)
        for (const key of ['search', 'account', 'page']) next.delete(key)
        setParams(next, { replace: true })
      }}
      filters={!recordId && !editor ? <>
        {accountId && <p>{t('cash.account')}: {data?.selectedAccount?.title ?? accountId}</p>}
        <Input type="search" aria-label={t('cash.search')}
          placeholder={t('cash.search')} value={search} maxLength={160}
          onChange={e => changeParam('search', e.target.value)} />
      </> : null}
      title={cashAreaLabel('schedules', t)} flowOwnsBack={Boolean(editor)}
      onBack={() => {
        if (editor) closeEditor()
        else void open(recordId ? cashSchedulePath() : '/finance')
      }}
      actions={!editor ? actions.map((option, index) => ({ id: option.id, label: option.label, priority: 100 - index,
        primary: index === 0, onSelect: () => {
          if (authorise()) { setEditor({ action: option.id as CashAction, selection: detail?.row }); setSaved(false) }
        } })) : []} />
    <PageBody className="[overflow-wrap:anywhere]">
      {editor ? <CashForm key={editor.action} action={editor.action} selection={editor.selection}
        preferredCurrency={data?.preferredCurrency ?? null} canUse={authorise} visible={authorise()}
        onCancel={closeEditor}
        onSaved={() => { setEditor(null); setSaved(true); query.refetch() }} /> : null}
      {!valid ? <p role="alert">{t('cash.schedule.notFound')}</p>
        : query.isError ? <div className="grid justify-items-start gap-2">
          <p role="alert">{t('cash.' + cashErrorKey(query.error))}</p>
          <button type="button" className="admin-button admin-button-secondary" onClick={query.refetch}>{t('cash.retry')}</button>
        </div> : !data ? <p role="status">{t('cash.loading')}</p>
          : editor && !authorise() ? <p role="alert">{t('cash.denied')}</p>
            : editor ? null : inventory ? <FinanceDataTable model={inventory.table} onOpen={scheduleId => {
              if (query.canUse()) void open(cashSchedulePath(scheduleId))
            }} /> : detail ? <>
              {detail.row.schedule ? <CashScheduleProposals key={detail.row.id} scheduleId={detail.row.id}
                proposalId={proposalId} revision={detail.row.schedule.revision} onDecided={query.refetch}
                canPost={detail.actions.some(action => action.id === 'postScheduled')} /> : null}
              <Section title={detail.facts.title}>
                <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {detail.facts.facts.map(fact => <div key={fact.label} className="min-w-0">
                    <dt className="text-sm text-[color:var(--tx2)]">{fact.label}</dt>
                    <dd className="break-words">{fact.value}</dd>
                  </div>)}
                </dl>
              </Section>
              <Section title={detail.history.title}>
                <FinanceDataTable model={detail.history} onOpen={openTransaction}
                  canOpen={date => Boolean(detail.transactionPaths[date])} />
              </Section>
            </> : <p role="alert">{t('cash.schedule.notFound')}</p>}
      {saved ? <p role="status">{t('cash.saved')}</p> : null}
    </PageBody>
    {!editor && count > 1 ? <PageFooter><PaginationFooter page={page - 1} pageSize={FINANCE_CASH_PAGE_SIZE}
      pageCount={count} label="" showPageSize={false} canNext={page < count} canPrevious={page > 1}
      onPageSizeChange={() => undefined} onPageChange={n => changeParam('page', String(n + 1))} /></PageFooter> : null}
  </div>
}
