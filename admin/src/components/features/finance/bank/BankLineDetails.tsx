import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useCashPage } from '../../../../facades/finance-cash/api'
import { bankAmount, bankCandidateTitle, bankCandidatesModel, bankDate, bankListPath, bankRecordPath, type BankTab } from '../../../../facades/finance-cash/bank-model'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Icon } from '../../../primitives/icons'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { Input } from '../../../shared/FormControls'
import { PageBody, PageFooter, Section } from '../../../shared/PageBody'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { FinanceDataTable } from '../FinanceDataTable'
import { BankCombineMatch, type BankChoice } from './BankCombineMatch'
import { BankFeedback } from './BankFeedback'
import { BankMatchHistory } from './BankMatchHistory'
import { BankMatchProposals } from './BankMatchProposals'
import { BankPager } from './BankPager'
import { useBankMutation } from './useBankMutation'
import { FinanceBusinessLine } from '../entities/FinanceBusinessLine'

/** `next` is the set the line will hold (empty removes the match); `expected` is the set the person saw. */
type Decision = { next: string[]; shown: BankChoice[]; expected: string[] }
const sameIds = (left: string[], right: string[]) => [...left].sort().join() === [...right].sort().join()

export function BankLineDetails({ id, tab, accountId, proposalId }: {
  id: string; tab: BankTab; accountId?: string; proposalId?: string
}) {
  const { t, i18n } = useTranslation('finance')
  const { t: common } = useTranslation('common')
  const open = useOpenRoute()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [decision, setDecision] = useState<Decision>()
  const [combine, setCombine] = useState(false)
  const [chosen, setChosen] = useState<BankChoice[]>([])
  const query = useCashPage('reconciliation', 1, '', { lineId: id, lineHistoryPage: '1', ...(accountId && { accountId }) })
  const line = query.data?.rows[0]
  const matched = line?.matchedEntries ?? []
  const canMatch = Boolean(query.data?.reconcile && line && !line.locked)
  const canUse = () => Boolean(canMatch && query.canUse())
  const showCandidates = canMatch && !matched.length
  const candidates = useCashPage('reconciliation', page, search,
    { candidateFor: id, ...(combine && { candidateGroup: 'true' }) }, showCandidates)
  const mutation = useBankMutation(canUse)
  const date = (value: string) => bankDate(value, i18n.language)
  const money = (value: string) => line?.currency ? bankAmount(value, line.currency, i18n.language) : value
  const action = !decision?.next.length ? t('cash.action.unmatch')
    : decision.next.length > 1 ? t('bank.matchSelected') : t('cash.action.match')
  const source = line?.source
  const stale = Boolean(decision && line && !sameIds(matched.map(entry => entry.id), decision.expected))
  const decide = (next: BankChoice[]) => {
    if (!canUse()) return
    mutation.clear()
    setDecision({ next: next.map(choice => choice.id), shown: next, expected: [] })
  }
  const refreshMatch = () => {
    setDecision(undefined)
    setChosen([])
    setCombine(false)
    query.refetch()
    candidates.refetch()
  }
  const requestRemoval = () => {
    if (!canUse()) return
    mutation.clear()
    const shown = matched.map(({ id, description, date, amount }) => ({ id, title: description, date, amount }))
    setDecision({ next: [], expected: shown.map(entry => entry.id), shown })
  }

  return <div className="flex h-full min-h-0 min-w-0 flex-col" data-nessie-private>
    <ScreenHeader title={t('bank.line')} leading={<Icon name="credits" size="lg" />}
      onBack={() => { void open(bankListPath(tab, accountId)) }} />
    <PageBody>
      <FinanceBusinessLine />
      {!query.data ? <BankFeedback error={query.isError ? query.error : undefined} retry={query.refetch} />
        : !line ? <p role="alert">{t('bank.missing')}</p> : <>
          <Section title={line.title}>
            <ul className="grid gap-2">
              <li>{t('cash.account')} <strong>{line.account}</strong></li>
              <li>{t('cash.date')} <strong>{line.date ? date(line.date) : ''}</strong></li>
              <li>{t('cash.reference')} <strong className="break-words">{line.reference}</strong></li>
              <li>{t('cash.amount')} <strong>{line.amount ? money(line.amount) : ''}</strong></li>
            </ul>
            {source ? <button type="button" className="admin-button admin-button-secondary justify-self-start"
              onClick={() => { if (query.canUse()) void open(bankRecordPath(source.statementId, 'statements', accountId)) }}>
              {t('bank.fromStatement', { date: date(source.endDate), row: source.row })}
            </button> : null}
          </Section>
          {matched.length ? <Section title={t('cash.matched')}>
            <ul className="grid gap-3">
              {matched.map(entry => <li key={entry.id} className="flex flex-wrap items-center justify-between gap-2">
                <span className="break-words">{entry.description} · {date(entry.date)} · {money(entry.amount)}</span>
                <button type="button" className="admin-button admin-button-secondary"
                  aria-label={matched.length > 1
                    ? t('bank.viewNamedTransaction', { name: entry.description + ' · ' + money(entry.amount) }) : undefined}
                  onClick={() => { if (query.canUse()) void open('/finance/live/cash/transactions/' + entry.id) }}>
                  {t('bank.viewTransaction')}
                </button>
              </li>)}
            </ul>
            {canMatch ? <button type="button" className="admin-button admin-button-secondary justify-self-start"
              onClick={requestRemoval}>{t('cash.action.unmatch')}</button> : null}
          </Section> : null}
          {line.locked ? <p>{t('bank.lockedLine')}</p> : null}
          {line.accountId ? <BankMatchProposals lineId={line.id} accountId={line.accountId} proposalId={proposalId}
            previousMatchKey={line.matchHistory?.rows[0]?.key ?? null} matchedIds={matched.map(entry => entry.id)}
            canDecide={canUse} onCompleted={refreshMatch} /> : null}
          {showCandidates ? <Section title={t(combine ? 'bank.combine' : 'bank.candidates')}
            description={t(combine ? 'bank.combineHelp' : 'bank.candidateHelp')}>
            {candidates.data && candidates.data.total === 0 && !search ? <button type="button"
              className="admin-button admin-button-secondary justify-self-start"
              onClick={() => { if (query.canUse()) void open('/finance/live/cash/transactions') }}>
              {t('bank.viewTransactionList')}
            </button> : null}
            <Input type="search" aria-label={t('bank.findTransaction')} placeholder={t('bank.findTransaction')}
              value={search} onChange={event => { setSearch(event.target.value); setPage(1) }} />
            {!candidates.data ? <BankFeedback error={candidates.isError ? candidates.error : undefined}
              retry={candidates.refetch} />
              : combine && line.currency && line.amount ? <BankCombineMatch rows={candidates.data.rows} chosen={chosen}
                onChoose={setChosen} currency={line.currency} lineAmount={line.amount}
                canUse={() => canUse() && candidates.canUse()} onMatch={() => decide(chosen)} />
                : <FinanceDataTable model={bankCandidatesModel(candidates.data.rows, i18n.language, t)}
                  onOpen={entryId => {
                    const entry = candidates.data?.rows.find(row => row.id === entryId)
                    if (entry && candidates.canUse()) decide([{ id: entryId, title: bankCandidateTitle(entry),
                      date: entry.date ?? '', amount: entry.amount ?? '' }])
                  }} />}
            <button type="button" className="admin-button admin-button-secondary justify-self-start"
              onClick={() => { setCombine(!combine); setChosen([]); setPage(1) }}>
              {t(combine ? 'bank.exactOnly' : 'bank.combine')}
            </button>
          </Section> : null}
          {mutation.error && !decision ? <BankFeedback error={mutation.error} retry={query.refetch} /> : null}
          {line.matchHistory && line.matchHistory.total > 0 ? <BankMatchHistory key={line.id} lineId={line.id}
            initial={line.matchHistory}
            openEntry={entryId => { if (query.canUse()) void open('/finance/live/cash/transactions/' + entryId) }} /> : null}
        </>}
    </PageBody>
    {showCandidates && candidates.data ? <PageFooter><BankPager page={page} total={candidates.data.total}
      onChange={setPage} /></PageFooter> : null}
    <ConfirmDialog open={Boolean(decision && canMatch)} title={action} confirmLabel={action} cancelLabel={common('cancel')}
      pending={mutation.busy} stackActionsOnPhone confirmDisabled={stale}
      onCancel={() => { setDecision(undefined); mutation.clear() }}
      body={<div data-nessie-private className="grid gap-2">
        <ul className="grid gap-1">{decision?.shown.map(entry => <li key={entry.id}>
          {[entry.title, entry.date && date(entry.date), entry.amount && money(entry.amount)].filter(Boolean).join(' · ')}
        </li>)}</ul>
        {stale ? <p role="alert">{t('cash.conflict')}</p> : mutation.error ? <BankFeedback error={mutation.error} /> : null}
      </div>}
      onConfirm={() => {
        if (!decision || !line || stale) return
        void mutation.run({ action: 'matchGroup', lineId: line.id, entryIds: decision.next,
          expectedEntryIds: decision.expected }, refreshMatch)
      }} />
  </div>
}
