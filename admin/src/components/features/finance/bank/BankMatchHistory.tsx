import { useState } from 'react'
import { FINANCE_BANK_MATCH_HISTORY_PAGE_SIZE, type FinanceCashBankMatchHistory } from '@nessie/schemas/finance-cash'
import { useTranslation } from 'react-i18next'
import { formatDateTime } from '../../../../i18n/formatters'
import { bankAmount, bankDate } from '../../../../facades/finance-cash/bank-model'
import { useCashPage } from '../../../../facades/finance-cash/api'
import { Section } from '../../../shared/PageBody'
import { BankFeedback } from './BankFeedback'
import { BankPager } from './BankPager'

export function BankMatchHistory({ lineId, initial, openEntry }: {
  lineId: string
  initial: FinanceCashBankMatchHistory
  openEntry: (id: string) => void
}) {
  const { t, i18n: { language } } = useTranslation('finance')
  const [page, setPage] = useState(1)
  const query = useCashPage('reconciliation', 1, '', { lineId, lineHistoryPage: String(page) }, page > 1)
  const history = page === 1 ? initial : query.data?.rows[0]?.matchHistory
  return <Section title={t('bankHistory.title')}>
    {history ? <ol className="grid gap-4">
      {history.rows.map(event => <li key={event.key} className="grid gap-2">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <time dateTime={event.at} title={event.at}>{formatDateTime(event.at, language)}</time>
          <span className="break-all">{t('bankHistory.actor', { id: event.actorId })}</span>
        </div>
        <dl className="grid gap-2 sm:grid-cols-2">
          {([{ key: 'before', entries: event.previousEntries }, { key: 'after', entries: event.entries }] as const)
            .map(({ key, entries }) => <div key={key}>
              <dt className="font-semibold">{t(`bankHistory.${key}`)}</dt>
              <dd>{entries.length === 0 ? t('bankHistory.noMatch') : <ul>
                {entries.map(entry => <li key={entry.id}>
                  <button type="button" onClick={() => openEntry(entry.id)}
                    className="min-h-11 text-start underline underline-offset-2">
                    {entry.description} · {bankDate(entry.date, language)} ·{' '}
                    {bankAmount(entry.amount, entry.currency, language)}
                  </button>
                </li>)}
              </ul>}</dd>
            </div>)}
        </dl>
      </li>)}
    </ol> : <BankFeedback error={query.isError ? query.error : undefined} retry={query.refetch} />}
    {initial.total > FINANCE_BANK_MATCH_HISTORY_PAGE_SIZE
      ? <BankPager page={page} total={initial.total} onChange={setPage} /> : null}
  </Section>
}
