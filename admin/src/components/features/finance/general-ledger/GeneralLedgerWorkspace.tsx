import { FinanceAccessDoorway } from '../FinanceTeamAccess'
import { financeSettingsPath } from '../../../../navigation/finance-settings-paths'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useParams, useSearchParams } from 'react-router-dom'
import { GeneralLedgerSourceKindSchema, type GeneralLedgerSourceKind } from '@nessie/schemas/finance-general-ledger'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { generalLedgerError, generalLedgerPath, useGeneralLedger, useGeneralLedgerCounterparts, useGeneralLedgerHistory,
  useGeneralLedgerJournal, useGeneralLedgerSources } from '../../../../facades/finance-general-ledger'
import { ledgerChartTable, ledgerHistoryTable, ledgerJournalFacts, ledgerLines,
  ledgerSourceFacts, ledgerSourceFilter, ledgerSourceTable } from '../../../../facades/finance-ledger-presentation'
import { FinanceDataTable } from '../FinanceDataTable'
import { LedgerSourceReferences } from './LedgerSourceReferences'
import { FinanceFacts } from '../FinanceCatalogue'
import { FinanceFieldControl } from '../FinanceFieldControl'
import { PageBody } from '../../../shared/PageBody'
import { FormField } from '../../../shared/FormField'
import { Input, Select } from '../../../shared/FormControls'
import { FinanceFilterHeader } from '../FinanceFilterHeader'
import { Icon } from '../../../primitives/icons'
import { TabBar } from '../../../primitives/TabBar'
import { LedgerDrafts, LedgerJournalForm, LedgerPeriodForm,
  type Workspace } from './LedgerForms'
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
      if (canUse()) void open(financeSettingsPath('ledger', 'add=account'))
    }}>{t('ledger.addAccount')}</button>}
    <FinanceDataTable layout="auto" model={ledgerChartTable(workspace.accounts, t)} onOpen={id => {
      if (canUse()) void open(generalLedgerPath + '/history?accountId=' + id)
    }} />
  </div>
}

function LedgerHistory({ workspace, canUse }: ActiveWorkspace) {
  const { t, i18n } = useTranslation('finance')
  const open = useOpenRoute()
  const [params, setParams] = useSearchParams()
  const query = ledgerHistoryParams(params)
  const history = useGeneralLedgerHistory(query.toString(), true)
  return <div className="grid gap-4">
    {workspace.canWrite && workspace.accounts.length >= 2 && <button type="button" className={primary + ' justify-self-start'}
      onClick={() => { if (canUse()) void open(generalLedgerPath + '/journals/new') }}>{t('ledger.newJournal')}</button>}
    {history.data ? <>
      <FinanceDataTable layout="auto" model={ledgerHistoryTable(history.data.rows, i18n.language, t)}
        canOpen={(_id, row) => Boolean(row.openLabel)}
        onOpen={id => {
          const search = query.toString()
          if (history.canUse()) void open(journalPath(id) + (search ? '?' + search : ''))
        }} />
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
  const inventory = ledgerSourceTable(sources.data?.rows ?? [], workspace.book, canPostSources, t)
  const chosenAction = inventory.model.rows.find(row => row.id === selected)?.openLabel
  if (chosen && !chosen.journalId && chosenAction) {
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
    {inventory.settings && <button type="button"
      className={secondary + ' justify-self-start'} onClick={() => {
        if (sources.canUse()) void open(financeSettingsPath('reporting'))
      }}>{t('reporting.settings')}</button>}
    {sources.data ? <>
      <FinanceDataTable model={inventory.model} expandable={false}
        canOpen={(_id, row) => Boolean(row.openLabel)}
        onOpen={id => {
          if (!sources.canUse()) return
          const row = sources.data?.rows.find(item => item.ref.id === id)
          if (!row) return
          if (row.journalId) {
            const snapshot = pin && row.postedBySequence ? '?' + new URLSearchParams({ throughSequence: pin }) : ''
            void open(journalPath(row.journalId) + snapshot)
          } else onChange({ selected: id })
        }} />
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
  const facts = ledgerJournalFacts(journal, i18n.language, t)
  const related = journal.reversesId ?? journal.reversedById
  return <div className="grid gap-4">
    <h2 className="break-words">{facts.title}</h2>
    <FinanceFacts group={facts} />
    <FinanceDataTable model={ledgerLines(journal.lines, currency, t)} expandable={false} />
    {journal.sources.length > 0 && <LedgerSourceReferences group={ledgerSourceFacts(journal.sources, t)} />}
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
  const [params, setParams] = useSearchParams()
  const { t } = useTranslation('finance')
  const open = useOpenRoute()
  const query = useGeneralLedger()
  const [sourceSelection, setSourceSelection] = useState<SourceSelection>({
    kind: 'cash_entry', after: null, selected: null,
  })
  const [reverse, setReverse] = useState(false)
  const data = query.data
  const tab: LedgerTab = tabs.find(value => value === ledgerArea) ?? 'accounts'
  const newJournal = journalId === 'new'
  const title = newJournal ? 'newJournal' : journalId ? 'viewJournal' : 'title'
  const active = data?.book ? { workspace: { ...data, book: data.book }, canUse: query.canUse } : null
  const historySearch = ledgerHistoryParams(new URLSearchParams(search)).toString()
  const back = journalId ? generalLedgerPath + '/history' + (historySearch ? '?' + historySearch : '')
    : '/finance'
  const denied = <><p role="status">{t('ledger.errors.denied')}</p><FinanceAccessDoorway /></>
  const showJournal = ({ id }: { id: string }) => { void open(journalPath(id)) }
  const openTab = (value: LedgerTab) => {
    if (query.canUse()) void open(value === 'accounts' ? generalLedgerPath : generalLedgerPath + '/' + value)
  }
  const updateHistoryFilter = (key: 'accountId' | 'from' | 'until', value: string) => {
    setParams(current => {
      const next = new URLSearchParams(current)
      next.delete('before')
      if (value) next.set(key, value)
      else next.delete(key)
      return next
    }, { replace: true })
  }
  return <LedgerDrafts>
    <div className="flex h-full min-h-0 min-w-0 flex-col" data-nessie-private>
      <FinanceFilterHeader filters={active && !journalId && tab === 'sources' && !sourceSelection.selected
        ? <FinanceFieldControl field={ledgerSourceFilter(sourceSelection.kind, t)} change={(_, value) =>
          setSourceSelection({ kind: GeneralLedgerSourceKindSchema.parse(value), after: null, selected: null })} />
        : active && !journalId && tab === 'history' ? <>
          <FormField label={t('cash.account')}><Select value={params.get('accountId') ?? ''}
            onChange={event => updateHistoryFilter('accountId', event.target.value)}>
            <option value="">{t('cashReports.allEntries')}</option>
            {active.workspace.accounts.map(account =>
              <option key={account.id} value={account.id}>{account.name}</option>)}
          </Select></FormField>
          <FormField label={t('cash.from')}><Input type="date" value={params.get('from') ?? ''}
            max={params.get('until') ?? undefined} onChange={event => updateHistoryFilter('from', event.target.value)} /></FormField>
          <FormField label={t('cash.to')}><Input type="date" value={params.get('until') ?? ''}
            min={params.get('from') ?? undefined} onChange={event => updateHistoryFilter('until', event.target.value)} /></FormField>
        </> : null}
        count={tab === 'sources' ? Number(sourceSelection.kind !== 'cash_entry')
          : Number(params.has('accountId')) + Number(params.has('from') || params.has('until'))}
        onClear={() => {
          if (tab === 'sources') setSourceSelection({ kind: 'cash_entry', after: null, selected: null })
          else {
            const next = new URLSearchParams(params)
            for (const key of ['accountId', 'from', 'until', 'before']) next.delete(key)
            setParams(next, { replace: true })
          }
        }} title={t('ledger.' + title)} leading={<Icon name="credits" size="lg" />}
        onBack={() => { void open(back) }} />
      <PageBody className="[overflow-wrap:anywhere]">
        {data && pathname === generalLedgerPath && <LedgerProposals proposalId={params.get('proposal') ?? undefined}
          bookId={data.book?.id} canWrite={data.canWrite} canClose={data.canClose}
          canUse={query.canUse} onCompleted={query.refetch} />}
        {!data ? <ReadStatus error={query.error} retry={query.refetch} /> : !active ? <>
          <p>{t('ledger.setupHelp')}</p>
          {data.canWrite
            ? <button type="button" className={secondary} onClick={() => {
              if (query.canUse()) void open(financeSettingsPath('ledger'))
            }}>{t('bankSettings.settings')}</button> : denied}
        </> : newJournal ? (data.canWrite ? <LedgerJournalForm book={active.workspace.book} today={data.today}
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
  </LedgerDrafts>
}
