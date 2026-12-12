import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useParams, useSearchParams } from 'react-router-dom'
import { GeneralLedgerSourceKindSchema, type GeneralLedgerSourceKind } from '@nessie/schemas/finance-general-ledger'
import {
  generalLedgerError, generalLedgerPath, useGeneralLedger, useGeneralLedgerCounterparts, useGeneralLedgerHistory,
  useGeneralLedgerJournal, useGeneralLedgerSources,
} from '../../../../facades/finance-general-ledger'
import {
  ledgerChartTable, ledgerHistoryTable, ledgerJournalFacts, ledgerLines,
  ledgerSourceFacts, ledgerSourceFilter, ledgerSourceTable,
} from '../../../../facades/finance-ledger-presentation'
import { useSearchParamPatch } from '../../../../hooks/useUrlParams'
import { buildQueryString, withQueryParams } from '../../../../lib/url'
import { financeSettingsPath } from '../../../../navigation/finance-settings-paths'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Icon } from '../../../primitives/icons'
import { Select } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { CashListPeriod } from '../cash/CashListPeriod'
import { FinanceFacts } from '../FinanceCatalogue'
import { FinanceDataTable } from '../FinanceDataTable'
import { FinanceFieldControl } from '../FinanceFieldControl'
import { FinanceFilterHeader } from '../FinanceFilterHeader'
import { FinanceListLayout } from '../FinanceListLayout'
import { FinanceReadState } from '../FinanceReadState'
import { FinanceAccessDoorway } from '../FinanceTeamAccess'
import { FinanceViewTabs } from '../FinanceViewTabs'
import { LedgerDrafts, LedgerJournalForm, LedgerPeriodForm, type Workspace } from './LedgerForms'
import { LedgerPager } from './LedgerPager'
import { LedgerProposals } from './LedgerProposals'
import { LedgerSourceReferences } from './LedgerSourceReferences'

const secondary = 'admin-button admin-button-secondary'
const primary = 'admin-button admin-button-primary'
const tabs = ['accounts', 'history', 'sources', 'close'] as const
type LedgerTab = typeof tabs[number]
const journalPath = (id: string) => generalLedgerPath + '/journals/' + id
const historyKeys = ['accountId', 'from', 'until', 'before', 'throughSequence'] as const

const ledgerHistoryQuery = (params: URLSearchParams) => buildQueryString(
  Object.fromEntries(historyKeys.map(key => [key, params.get(key)])),
)
type ActiveWorkspace = { workspace: Workspace & { book: NonNullable<Workspace['book']> }; canUse: () => boolean }
type SourceSelection = { kind: GeneralLedgerSourceKind; after: string | null; selected: string | null }

function LedgerReadStatus({ error, retry }: { error?: unknown; retry?: () => void }) {
  const { t } = useTranslation('finance')
  return <FinanceReadState error={error} errorMessage={err => t('ledger.errors.' + generalLedgerError(err))} retry={error ? retry : undefined} />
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
  const [params] = useSearchParams()
  const query = ledgerHistoryQuery(params)
  const history = useGeneralLedgerHistory(query, true)
  return <div className="grid gap-4">
    {workspace.canWrite && workspace.accounts.length >= 2 && <button type="button" className={primary + ' justify-self-start'}
      onClick={() => { if (canUse()) void open(generalLedgerPath + '/journals/new') }}>{t('ledger.newJournal')}</button>}
    {history.data ? <>
      <FinanceDataTable layout="auto" model={ledgerHistoryTable(history.data.rows, i18n.language, t)}
        canOpen={(_id, row) => Boolean(row.openLabel)}
        onOpen={id => { if (history.canUse()) void open(journalPath(id) + (query ? '?' + query : '')) }} />
      <LedgerPager name="before" next={history.data.next} pin={history.data.throughSequence} canUse={history.canUse} />
    </> : <LedgerReadStatus error={history.error} retry={history.refetch} />}
  </div>
}

function LedgerSources({ workspace, canUse, selection, onChange }: ActiveWorkspace & {
  selection: SourceSelection; onChange: (patch: Partial<SourceSelection>) => void;
}) {
  const { t } = useTranslation('finance')
  const open = useOpenRoute()
  const [routeParams] = useSearchParams()
  const { kind, after, selected } = selection
  const from = routeParams.get('from'), until = routeParams.get('until'), pin = routeParams.get('throughSequence')
  const query = buildQueryString({ kind, after, from, until, throughSequence: pin })
  const sources = useGeneralLedgerSources(query, true)
  const chosen = sources.data?.rows.find(row => row.ref.id === selected)
  const canMatch = kind === 'cash_entry' || kind === 'native_settlement' || kind === 'native_refund'
  const counterparts = useGeneralLedgerCounterparts(canMatch ? chosen?.ref : undefined)
  const inventory = ledgerSourceTable(
    sources.data?.rows ?? [],
    workspace.book,
    workspace.canWrite && workspace.accounts.length >= 2,
    t,
  )
  const chosenAction = inventory.model.rows.find(row => row.id === selected)?.openLabel
  if (chosen && !chosen.journalId && chosenAction) {
    return <div className="grid gap-4">
      <button type="button" className={secondary + ' justify-self-start'} onClick={() => onChange({ selected: null })}>
        {t('ledger.backToSources')}
      </button>
      {canMatch && (counterparts.isError || !counterparts.data)
        ? <LedgerReadStatus error={counterparts.error} retry={counterparts.refetch} /> : <>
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
    {inventory.settings && <button type="button" className={secondary + ' justify-self-start'} onClick={() => {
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
            void open(withQueryParams(
              journalPath(row.journalId),
              pin && row.postedBySequence ? { throughSequence: pin } : undefined,
            ))
          } else onChange({ selected: id })
        }} />
      <LedgerPager name="after" next={sources.data.next} canUse={sources.canUse} />
    </> : <LedgerReadStatus error={sources.error} retry={sources.refetch} />}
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
  if (!query.data) return <LedgerReadStatus error={query.error} retry={query.refetch} />
  const { journal, currency } = query.data
  const facts = ledgerJournalFacts(journal, i18n.language, t)
  const related = journal.reversesId ?? journal.reversedById
  return <div className="grid gap-4">
    <h2 className="break-words">{facts.title}</h2>
    <FinanceFacts group={facts} />
    <FinanceDataTable model={ledgerLines(journal.lines, currency, t)} expandable={false} />
    {journal.sources.length > 0 && <LedgerSourceReferences group={ledgerSourceFacts(journal.sources, t)} />}
    {related && <button type="button" className={secondary + ' justify-self-start'} onClick={() => {
      const search = ledgerHistoryQuery(params)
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
  const [params, patchParams] = useSearchParamPatch()
  const { t } = useTranslation('finance')
  const open = useOpenRoute()
  const query = useGeneralLedger()
  const sourceSelection: SourceSelection = {
    kind: GeneralLedgerSourceKindSchema.safeParse(params.get('kind')).data ?? 'cash_entry',
    after: params.get('after'), selected: params.get('selected'),
  }
  const setSourceSelection = (patch: Partial<SourceSelection>) => patchParams(
    patch, { clear: 'kind' in patch ? ['after', 'page', 'trail', 'selected'] : [] },
  )
  const [reverse, setReverse] = useState(false)
  const data = query.data
  const tab: LedgerTab = tabs.find(value => value === ledgerArea) ?? 'accounts'
  const newJournal = journalId === 'new'
  const title = newJournal ? 'newJournal' : journalId ? 'viewJournal' : 'title'
  const active = data?.book ? { workspace: { ...data, book: data.book }, canUse: query.canUse } : null
  const historySearch = ledgerHistoryQuery(new URLSearchParams(search))
  const back = journalId ? generalLedgerPath + '/history' + (historySearch ? '?' + historySearch : '') : '/finance'
  const denied = <><p role="status">{t('ledger.errors.denied')}</p><FinanceAccessDoorway /></>
  const showJournal = ({ id }: { id: string }) => { void open(journalPath(id)) }
  const openTab = (value: LedgerTab) => {
    if (query.canUse()) void open(value === 'accounts' ? generalLedgerPath : generalLedgerPath + '/' + value, { replace: true })
  }
  const updateHistoryFilter = (patch: Record<string, string>) =>
    patchParams(patch, { clear: ['before', 'page', 'trail'] })

  return <LedgerDrafts>
    <div className="flex h-full min-h-0 min-w-0 flex-col" data-nessie-private>
      <FinanceFilterHeader
        filters={active && !journalId && tab === 'sources' && !sourceSelection.selected
          ? <FinanceFieldControl field={ledgerSourceFilter(sourceSelection.kind, t)} change={(_, value) =>
            setSourceSelection({ kind: GeneralLedgerSourceKindSchema.parse(value), after: null, selected: null })} />
          : active && !journalId && tab === 'history' ? <>
            <FormField label={t('cash.account')}><Select value={params.get('accountId') ?? ''}
              onChange={event => updateHistoryFilter({ accountId: event.target.value })}>
              <option value="">{t('cashReports.allEntries')}</option>
              {active.workspace.accounts.map(account => (
                <option key={account.id} value={account.id}>{account.name}</option>
              ))}
            </Select></FormField>
            <CashListPeriod key={[params.get('from'), params.get('until')].join(':')}
              since={params.get('from') ?? ''} until={params.get('until') ?? ''}
              onApply={(from, until) => updateHistoryFilter({ from, until })} />
          </> : null}
        count={tab === 'sources' ? Number(sourceSelection.kind !== 'cash_entry')
          : Number(params.has('accountId')) + Number(params.has('from') || params.has('until'))}
        onClear={() => {
          if (tab === 'sources') setSourceSelection({ kind: 'cash_entry', after: null, selected: null })
          else patchParams({ accountId: null, from: null, until: null, before: null, page: null, trail: null })
        }}
        title={t('ledger.' + title)} leading={<Icon name="credits" size="lg" />}
        onBack={() => { void open(back) }}
      />
      <FinanceListLayout>
        {data && pathname === generalLedgerPath && <LedgerProposals proposalId={params.get('proposal') ?? undefined}
          bookId={data.book?.id} canWrite={data.canWrite} canClose={data.canClose}
          canUse={query.canUse} onCompleted={query.refetch} />}
        {!data ? <LedgerReadStatus error={query.error} retry={query.refetch} /> : !active ? <>
          <p>{t('ledger.setupHelp')}</p>
          {data.canWrite
            ? <button type="button" className={secondary} onClick={() => {
              if (query.canUse()) void open(financeSettingsPath('ledger'))
            }}>{t('bankSettings.settings')}</button> : denied}
        </> : newJournal ? (data.canWrite ? <LedgerJournalForm book={active.workspace.book} today={data.today}
          accounts={data.accounts} canUse={query.canUse} onSaved={showJournal} /> : denied)
          : journalId ? <LedgerJournal id={journalId} {...active} reverse={reverse}
            showReverse={() => setReverse(true)} /> : <FinanceViewTabs label={t('ledger.title')} value={tab}
              items={tabs.map(value => ({ value, label: t('ledger.' + value) }))} onChange={openTab}>
            {tab === 'accounts' && <LedgerChart {...active} />}
            {tab === 'history' && <LedgerHistory {...active} />}
            {tab === 'sources' && <LedgerSources {...active} selection={sourceSelection} onChange={setSourceSelection} />}
            {tab === 'close' && <>
              <p>{data.book?.closedThrough ? t('ledger.currentClose', { date: data.book.closedThrough }) : t('ledger.noClose')}</p>
              <button type="button" className={secondary + ' justify-self-start'} onClick={() => {
                if (query.canUse()) void open('/finance/live/cash/reports')
              }}>{t('menu.reports')}</button>
              {data.canClose ? <LedgerPeriodForm action="close" book={active.workspace.book} today={data.today}
                canUse={query.canUse} onSaved={query.refetch} /> : denied}
            </>}
          </FinanceViewTabs>}
      </FinanceListLayout>
    </div>
  </LedgerDrafts>
}
