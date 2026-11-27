import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useCashPage } from '../../../../facades/finance-cash/api'
import { bankAmount, bankCandidatesModel, bankDate, bankListPath, bankRecordPath, type BankTab } from '../../../../facades/finance-cash/bank-model'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Icon } from '../../../primitives/icons'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { Input } from '../../../shared/FormControls'
import { PageBody, PageFooter, Section } from '../../../shared/PageBody'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { FinanceDataTable } from '../FinanceDataTable'
import { BankFeedback } from './BankFeedback'
import { BankMatchHistory } from './BankMatchHistory'
import { BankPager } from './BankPager'
import { useBankMutation } from './useBankMutation'

export function BankLineDetails({ id, tab, accountId }: { id: string; tab: BankTab; accountId?: string }) {
  const { t, i18n } = useTranslation('finance')
  const { t: common } = useTranslation('common')
  const open = useOpenRoute()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [decision, setDecision] = useState<{ id: string | null; title: string; expectedEntryId: string | null }>()
  const query = useCashPage('reconciliation', 1, '', { lineId: id, lineHistoryPage: '1', ...(accountId && { accountId }) })
  const line = query.data?.rows[0]
  const canMatch = Boolean(query.data?.reconcile && line && !line.locked)
  const canUse = () => Boolean(canMatch && query.canUse())
  const showCandidates = canMatch && !line?.entryId
  const candidates = useCashPage('reconciliation', page, search, { candidateFor: id }, showCandidates)
  const mutation = useBankMutation(canUse)
  const date = (value: string) => bankDate(value, i18n.language)
  const action = decision?.id ? t('cash.action.match') : t('cash.action.unmatch')
  const source = line?.source
  const stale = Boolean(decision && (line?.entryId ?? null) !== decision.expectedEntryId)

  return <div className="flex h-full min-h-0 min-w-0 flex-col" data-nessie-private>
    <ScreenHeader title={t('bank.line')} leading={<Icon name="credits" size="lg" />}
      onBack={() => { void open(bankListPath(tab, accountId)) }} />
    <PageBody>
      {!query.data ? <BankFeedback error={query.isError ? query.error : undefined} retry={query.refetch} />
        : !line ? <p role="alert">{t('bank.missing')}</p> : <>
          <Section title={line.title}>
            <ul className="grid gap-2">
              <li>{t('cash.account')} <strong>{line.account}</strong></li>
              <li>{t('cash.date')} <strong>{line.date ? date(line.date) : ''}</strong></li>
              <li>{t('cash.reference')} <strong className="break-words">{line.reference}</strong></li>
              <li>{t('cash.amount')} <strong>
                {line.amount && line.currency ? bankAmount(line.amount, line.currency, i18n.language) : ''}
              </strong></li>
            </ul>
            {source ? <button type="button" className="admin-button admin-button-secondary justify-self-start"
              onClick={() => { if (query.canUse()) void open(bankRecordPath(source.statementId, 'statements', accountId)) }}>
              {t('bank.fromStatement', { date: date(source.endDate), row: source.row })}
            </button> : null}
          </Section>
          {line.matchedEntry ? <Section title={t('cash.matched')}>
            <p>{line.matchedEntry.description} · {date(line.matchedEntry.date)}</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="admin-button admin-button-secondary"
                onClick={() => { if (query.canUse() && line.matchedEntry) void open('/finance/live/cash/transactions/' + line.matchedEntry.id) }}>
                {t('bank.viewTransaction')}
              </button>
              {canMatch ? <button type="button" className="admin-button admin-button-secondary"
                onClick={() => {
                  if (canUse() && line.matchedEntry) setDecision({
                    id: null, title: line.matchedEntry.description, expectedEntryId: line.matchedEntry.id,
                  })
                }}>
                {t('cash.action.unmatch')}
              </button> : null}
            </div>
          </Section> : null}
          {line.locked ? <p>{t('bank.lockedLine')}</p> : null}
          {showCandidates ? <Section title={t('bank.candidates')} description={t('bank.candidateHelp')}>
            {candidates.data && candidates.data.total === 0 && !search ? <button type="button"
              className="admin-button admin-button-secondary justify-self-start"
              onClick={() => { if (query.canUse()) void open('/finance/live/cash/transactions') }}>
              {t('bank.viewTransactionList')}
            </button> : null}
            <Input type="search" aria-label={t('bank.findTransaction')} placeholder={t('bank.findTransaction')}
              value={search} onChange={event => { setSearch(event.target.value); setPage(1) }} />
            {candidates.data ? <FinanceDataTable model={bankCandidatesModel(candidates.data.rows, i18n.language, t)}
              onOpen={entryId => {
                const entry = candidates.data?.rows.find(row => row.id === entryId)
                if (entry && canUse() && candidates.canUse())
                  setDecision({ id: entryId, title: entry.title, expectedEntryId: null })
              }} /> : <BankFeedback error={candidates.isError ? candidates.error : undefined}
              retry={candidates.refetch} />}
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
      pending={mutation.busy} onCancel={() => { setDecision(undefined); mutation.clear() }} confirmDisabled={stale}
      body={<div data-nessie-private>
        <p>{decision?.title}</p>
        {stale ? <p role="alert">{t('cash.conflict')}</p> : mutation.error ? <BankFeedback error={mutation.error} /> : null}
      </div>}
      onConfirm={() => {
        if (!decision || !line || stale) return
        void mutation.run({ action: 'match', lineId: line.id, entryId: decision.id, expectedEntryId: decision.expectedEntryId },
          () => { setDecision(undefined); query.refetch(); candidates.refetch() })
      }} />
  </div>
}
