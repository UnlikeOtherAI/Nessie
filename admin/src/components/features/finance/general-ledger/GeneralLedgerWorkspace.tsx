import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useParams, useSearchParams } from 'react-router-dom'
import { GeneralLedgerSourceKindSchema, type GeneralLedgerSourceKind } from '@nessie/schemas/finance-general-ledger'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { generalLedgerError, generalLedgerPath, useGeneralLedger, useGeneralLedgerCounterparts, useGeneralLedgerHistory,
  useGeneralLedgerJournal, useGeneralLedgerSources } from '../../../../facades/finance-general-ledger'
import { DataTable } from '../../../shared/DataTable'
import { FormField } from '../../../shared/FormField'
import { Select } from '../../../shared/FormControls'
import { PageBody } from '../../../shared/PageBody'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { Icon } from '../../../primitives/icons'
import { TabBar } from '../../../primitives/TabBar'
import { FinanceHelpLayout } from '../FinanceHelpLayout'
import { LedgerAccountForm, LedgerDrafts, LedgerJournalForm, LedgerPeriodForm, LedgerSetupForm,
  type SourceRow, type Workspace } from './LedgerForms'
import { LedgerProposals } from './LedgerProposals'

const secondary = 'admin-button admin-button-secondary'
const primary = 'admin-button admin-button-primary'
const tabs = ['accounts', 'history', 'sources', 'close'] as const
type LedgerTab = typeof tabs[number]
const journalPath = (id: string) => generalLedgerPath + '/journals/' + id
const historyKeys = ['accountId', 'from', 'until', 'before', 'throughSequence'] as const

function ledgerHistoryParams(params: URLSearchParams) {
  const query = new URLSearchParams()
  for (const key of historyKeys) {
    const value = params.get(key)
    if (value) query.set(key, value)
  }
  return query
}
type ActiveWorkspace = { workspace: Workspace & { book: NonNullable<Workspace['book']> }; canUse: () => boolean }
type SourceSelection = { kind: GeneralLedgerSourceKind; after: string | null; selected: string | null }

function ReadStatus({ error, retry }: { error?: unknown; retry?: () => void }) {
  const { t } = useTranslation('finance')
  if (!error) return <p role="status">{t('cash.loading')}</p>
  return <div><p role="alert">{t('ledger.errors.' + generalLedgerError(error))}</p>
    {retry && <button type="button" className={secondary} onClick={retry}>{t('cash.retry')}</button>}
  </div>
}

function LedgerChart({ workspace, canUse }: ActiveWorkspace) {
  const { t } = useTranslation('finance')
  const open = useOpenRoute()
  return <div className="grid gap-4">
    {workspace.canWrite && <button type="button" className={primary + ' justify-self-start'} onClick={() => {
      if (canUse()) void open(generalLedgerPath + '/accounts/new')
    }}>{t('ledger.addAccount')}</button>}
    <DataTable label={t('ledger.accounts')} rows={workspace.accounts} rowKey={row => row.id} stackBelowSm expandable={false}
      empty={t('ledger.noAccounts')} rowActionLabel={() => t('ledger.accountHistory')}
      onRowClick={row => { if (canUse()) void open(generalLedgerPath + '/history?accountId=' + row.id) }}
      columns={[
        { key: 'code', header: t('ledger.code'), render: row => row.code },
        { key: 'name', header: t('ledger.name'), render: row => row.name },
        { key: 'kind', header: t('ledger.accountKind'), render: row => t('ledger.' + row.kind) },
      ]} />
  </div>
}

function LedgerHistory({ workspace, canUse }: ActiveWorkspace) {
  const { t, i18n } = useTranslation('finance')
  const open = useOpenRoute()
  const [params, setParams] = useSearchParams()
  const query = ledgerHistoryParams(params)
  const history = useGeneralLedgerHistory(query.toString(), true)
  const filter = workspace.accounts.find(account => account.id === params.get('accountId'))
  return <div className="grid gap-4">
    {workspace.canWrite && workspace.accounts.length >= 2 && <button type="button" className={primary + ' justify-self-start'}
      onClick={() => { if (canUse()) void open(generalLedgerPath + '/journals/new') }}>{t('ledger.newJournal')}</button>}
    {filter && <p>{filter.code} · {filter.name}</p>}
    {history.data ? <>
      <DataTable label={t('ledger.history')} rows={history.data.rows} rowKey={row => row.id} stackBelowSm expandable={false}
        empty={t('ledger.noHistory')} canOpenRow={row => row.action === 'post' || row.action === 'reverse'}
        rowActionLabel={() => t('ledger.viewJournal')} onRowClick={row => {
          const search = query.toString()
          if (history.canUse()) void open(journalPath(row.id) + (search ? '?' + search : ''))
        }} columns={[
          { key: 'entry', header: t('ledger.entry'), render: row => <>
            {[t('ledger.' + (row.journalKind ?? row.action)), row.memo ?? row.account?.name].filter(Boolean).join(' · ')}
            {row.closeCoverage && <div>{t('ledger.closeCoverage', { count: row.closeCoverage.pending,
              from: row.closeCoverage.from, until: row.closeCoverage.until })}</div>}
          </> },
          { key: 'date', header: t('ledger.effectiveDate'), render: row => row.date },
          { key: 'recorded', header: t('ledger.recorded'), render: row => new Date(row.recordedAt).toLocaleString(i18n.language) },
          { key: 'actor', header: t('ledger.actor'), render: row => <bdi className="break-all">{row.actorId}</bdi> },
        ]} />
      <div className="flex flex-wrap gap-2">
        {params.has('before') && <button type="button" className={secondary} onClick={() => {
          query.delete('before'); setParams(query, { replace: true })
        }}>{t('ledger.newest')}</button>}
        {history.data.next && <button type="button" className={secondary} onClick={() => {
          if (!history.data) return
          query.set('before', history.data.next!); query.set('throughSequence', history.data.throughSequence)
          setParams(query, { replace: true })
        }}>{t('ledger.older')}</button>}
      </div>
    </> : <ReadStatus error={history.error} retry={history.refetch} />}
  </div>
}

function LedgerSources({ workspace, canUse, selection, onChange }: ActiveWorkspace & {
  selection: SourceSelection; onChange: (patch: Partial<SourceSelection>) => void;
}) {
  const { t } = useTranslation('finance')
  const open = useOpenRoute()
  const [routeParams] = useSearchParams()
  const { kind, after, selected } = selection
  const params = new URLSearchParams({ kind, ...(after && { after }) })
  const from = routeParams.get('from')
  const until = routeParams.get('until')
  const pin = routeParams.get('throughSequence')
  if (from) params.set('from', from)
  if (until) params.set('until', until)
  if (pin) params.set('throughSequence', pin)
  const sources = useGeneralLedgerSources(params.toString(), true)
  const chosen = sources.data?.rows.find(row => row.ref.id === selected)
  const canMatch = kind === 'cash_entry' || kind === 'native_settlement' || kind === 'native_refund'
  const counterparts = useGeneralLedgerCounterparts(canMatch ? chosen?.ref : undefined)
  const canPostSources = workspace.canWrite && workspace.accounts.length >= 2
  const isReviewable = (row: SourceRow) => Boolean(!row.journalId && canPostSources
    && row.postingAmount && /[1-9]/.test(row.postingAmount)
    && row.date >= workspace.book.opensOn)
  const status = (row: SourceRow) => {
    if (row.journalId) return row.postedBySequence ? 'posted' : 'postedLater'
    if (row.date < workspace.book.opensOn) return 'beforeOpening'
    if (!row.postingAmount) return 'unmapped'
    if (workspace.book.closedThrough && row.date <= workspace.book.closedThrough) return 'closedSource'
    return 'unposted'
  }
  if (chosen && isReviewable(chosen)) {
    return <div className="grid gap-4">
      <button type="button" className={secondary + ' justify-self-start'} onClick={() => onChange({ selected: null })}>
        {t('ledger.backToSources')}
      </button>
      {canMatch && (counterparts.isError || !counterparts.data)
        ? <ReadStatus error={counterparts.error} retry={counterparts.refetch} /> : <>
        {counterparts.data?.more && <p>{t('ledger.moreMatches')}</p>}
        <LedgerJournalForm key={chosen.ref.id} book={workspace.book}
          accounts={workspace.accounts} today={workspace.today}
          source={chosen} aliases={counterparts.data?.rows}
          canUse={() => canUse() && sources.canUse() && (!canMatch || counterparts.canUse())}
          onSaved={receipt => { void open(journalPath(receipt.id)) }} />
      </>}
    </div>
  }
  return <div className="grid gap-4">
    <p>{t('ledger.sourceHelp')}</p>
    {from && until && <p>{from} – {until}</p>}
    {pin && <p>{t('ledger.sourceReportPin', { sequence: pin })}</p>}
    {sources.data?.rows.some(row => !row.journalId && row.postingAmount === null) && <button type="button"
      className={secondary + ' justify-self-start'} onClick={() => {
        if (sources.canUse()) void open('/finance/live/cash/preferences')
      }}>{t('reporting.settings')}</button>}
    <FormField label={t('ledger.sourceType')}><Select value={kind} onChange={event => {
      onChange({ kind: GeneralLedgerSourceKindSchema.parse(event.target.value), after: null, selected: null })
    }}>
      {GeneralLedgerSourceKindSchema.options.map(value => <option key={value} value={value}>{t('ledger.' + value)}</option>)}
    </Select></FormField>
    {sources.data ? <>
      <DataTable label={t('ledger.sources')} rows={sources.data.rows} rowKey={row => row.ref.id} stackBelowSm expandable={false}
        empty={t('ledger.noSources')} canOpenRow={row => Boolean(row.journalId) || isReviewable(row)}
        rowActionLabel={row => t(row.journalId ? 'ledger.viewJournal' : 'ledger.reviewSource')}
        onRowClick={row => {
          if (!sources.canUse()) return
          if (row.journalId) {
            const snapshot = pin && row.postedBySequence ? '?' + new URLSearchParams({ throughSequence: pin }) : ''
            void open(journalPath(row.journalId) + snapshot)
          } else onChange({ selected: row.ref.id })
        }} columns={[
          { key: 'source', header: t('ledger.source'), render: row => <bdi className="break-words">{row.label}</bdi> },
          { key: 'date', header: t('ledger.effectiveDate'), render: row => row.date },
          { key: 'amount', header: t('cash.amount'), align: 'right', render: row => row.amount + ' ' + row.currency },
          { key: 'status', header: t('ledger.status'), render: row => t('ledger.' + status(row)) },
        ]} />
      <div className="flex flex-wrap gap-2">
        {after && <button type="button" className={secondary}
          onClick={() => onChange({ after: null })}>{t('ledger.firstPage')}</button>}
        {sources.data.next && <button type="button" className={secondary} onClick={() => {
          if (sources.canUse()) onChange({ after: sources.data?.next ?? null })
        }}>{t('ledger.nextPage')}</button>}
      </div>
    </> : <ReadStatus error={sources.error} retry={sources.refetch} />}
  </div>
}

function LedgerJournal({ id, workspace, canUse, reverse, showReverse }: ActiveWorkspace & {
  id: string; reverse: boolean; showReverse: () => void;
}) {
  const { t, i18n } = useTranslation('finance')
  const open = useOpenRoute()
  const [params] = useSearchParams()
  const throughSequence = params.get('throughSequence') ?? undefined
  const query = useGeneralLedgerJournal(id, throughSequence)
  if (!query.data) return <ReadStatus error={query.error} retry={query.refetch} />
  const { journal, currency } = query.data
  const related = journal.reversesId ?? journal.reversedById
  return <div className="grid gap-4">
    <h2 className="break-words">{journal.memo}</h2>
    <dl className="grid gap-2 sm:grid-cols-2">
      <div><dt>{t('ledger.effectiveDate')}</dt><dd>{journal.date}</dd></div>
      <div><dt>{t('ledger.recorded')}</dt><dd>{new Date(journal.recordedAt).toLocaleString(i18n.language)}</dd></div>
      <div><dt>{t('ledger.actor')}</dt><dd className="break-all">{journal.actorId}</dd></div>
      <div><dt>{t('ledger.sequence')}</dt><dd>{journal.sequence}</dd></div>
      {journal.priorPeriodSource && <>
        <div><dt>{t('ledger.sourceDate')}</dt><dd>{journal.priorPeriodSource.sourceDate}</dd></div>
        <div><dt>{t('ledger.priorPeriodReason')}</dt><dd>{journal.priorPeriodSource.reason}</dd></div>
      </>}
    </dl>
    <DataTable label={t('ledger.viewJournal')} rows={journal.lines} rowKey={row => String(row.position)}
      stackBelowSm expandable={false} columns={[
      { key: 'account', header: t('ledger.account'), render: row => row.account.code + ' ' + row.account.name },
      { key: 'side', header: t('ledger.side'), render: row => t('ledger.' + row.side) },
      { key: 'amount', header: t('ledger.amount', { currency }), align: 'right', render: row => row.amount },
    ]} />
    {journal.sources.length > 0 && <ul aria-label={t('ledger.source')}>
      {journal.sources.map(ref => <li key={ref.kind + ref.id} className="break-all">{t('ledger.' + ref.kind)} · {ref.id}</li>)}
    </ul>}
    {related && <button type="button" className={secondary + ' justify-self-start'} onClick={() => {
      const search = ledgerHistoryParams(params).toString()
      if (query.canUse()) void open(journalPath(related) + (search ? '?' + search : ''))
    }}>{t(journal.reversesId ? 'ledger.originalJournal' : 'ledger.viewReversal')}</button>}
    {!related && !throughSequence && workspace.canWrite && (reverse ? <LedgerPeriodForm action="reverse" book={workspace.book}
      today={workspace.today} journalId={id} canUse={() => canUse() && query.canUse()}
      onSaved={receipt => { void open(journalPath(receipt.id)) }} />
      : <button type="button" className={secondary + ' justify-self-start'} onClick={showReverse}>
        {t('ledger.reverseJournal')}
      </button>)}
  </div>
}

export function GeneralLedgerWorkspace() {
  const { ledgerArea, journalId } = useParams()
  const { pathname, search } = useLocation()
  const [params] = useSearchParams()
  const { t } = useTranslation('finance')
  const open = useOpenRoute()
  const query = useGeneralLedger()
  const [sourceSelection, setSourceSelection] = useState<SourceSelection>({
    kind: 'cash_entry', after: null, selected: null,
  })
  const [reverse, setReverse] = useState(false)
  const data = query.data
  const tab: LedgerTab = tabs.find(value => value === ledgerArea) ?? 'accounts'
  const add = pathname.endsWith('/accounts/new')
  const newJournal = journalId === 'new'
  const title = add ? 'addAccount' : newJournal ? 'newJournal' : journalId ? 'viewJournal' : 'title'
  const active = data?.book ? { workspace: { ...data, book: data.book }, canUse: query.canUse } : null
  const historySearch = ledgerHistoryParams(new URLSearchParams(search)).toString()
  const back = journalId ? generalLedgerPath + '/history' + (historySearch ? '?' + historySearch : '')
    : add ? generalLedgerPath : '/finance'
  const denied = <p role="status">{t('ledger.errors.denied')}</p>
  const showJournal = ({ id }: { id: string }) => { void open(journalPath(id)) }
  const openTab = (value: LedgerTab) => {
    if (query.canUse()) void open(value === 'accounts' ? generalLedgerPath : generalLedgerPath + '/' + value)
  }
  return <LedgerDrafts><FinanceHelpLayout screenId="general-ledger" help={<p>{t('ledger.help')}</p>}>
    <div className="flex h-full min-h-0 min-w-0 flex-col" data-nessie-private>
      <ScreenHeader title={t('ledger.' + title)} leading={<Icon name="credits" size="lg" />}
        onBack={() => { void open(back) }} />
      <PageBody className="[overflow-wrap:anywhere]">
        {data && pathname === generalLedgerPath && <LedgerProposals proposalId={params.get('proposal') ?? undefined}
          bookId={data.book?.id} canWrite={data.canWrite} canClose={data.canClose}
          canUse={query.canUse} onCompleted={query.refetch} />}
        {!data ? <ReadStatus error={query.error} retry={query.refetch} /> : !active ? <>
          <p>{t('ledger.setupHelp')}</p>
          {data.canWrite
            ? <LedgerSetupForm today={data.today} canUse={query.canUse} onSaved={query.refetch} />
            : denied}
        </> : add ? (data.canWrite ? <LedgerAccountForm canUse={query.canUse}
          onSaved={() => { void open(generalLedgerPath) }} /> : denied)
          : newJournal ? (data.canWrite ? <LedgerJournalForm book={active.workspace.book} today={data.today}
            accounts={data.accounts} canUse={query.canUse} onSaved={showJournal} /> : denied)
          : journalId ? <LedgerJournal id={journalId} {...active} reverse={reverse}
            showReverse={() => setReverse(true)} /> : <div className="grid gap-4">
            <TabBar ariaLabel={t('ledger.title')} size="sm" touchTarget role="radiogroup" value={tab}
              items={tabs.map(value => ({ value, label: t('ledger.' + value) }))} onChange={openTab} />
            {tab === 'accounts' && <LedgerChart {...active} />}
            {tab === 'history' && <LedgerHistory {...active} />}
            {tab === 'sources' && <LedgerSources {...active} selection={sourceSelection}
              onChange={patch => setSourceSelection(current => ({ ...current, ...patch }))} />}
            {tab === 'close' && <>
              <p>{data.book?.closedThrough
                ? t('ledger.currentClose', { date: data.book.closedThrough })
                : t('ledger.noClose')}</p>
              <button type="button" className={secondary + ' justify-self-start'} onClick={() => {
                if (query.canUse()) void open('/finance/live/cash/reports')
              }}>{t('menu.reports')}</button>
              {data.canClose ? <LedgerPeriodForm action="close" book={active.workspace.book} today={data.today}
                canUse={query.canUse} onSaved={query.refetch} /> : denied}
            </>}
          </div>}
      </PageBody>
    </div>
  </FinanceHelpLayout></LedgerDrafts>
}
