import type { FinanceSession } from './finance-records'
import { financeAccount, ledgerMinor, type LedgerStatement } from './ledger-model'

export const precedingStatements = (session: FinanceSession, statement: LedgerStatement): LedgerStatement[] =>
  Object.values(session.records.ledger.statements).filter(item => item.id !== statement.id
    && item.accountId === statement.accountId && item.date < statement.date)
    .sort((a, b) => a.date.localeCompare(b.date))

/** The bank statement's retained closing, never recalculated cash, is the next opening. */
export const statementOpeningMinor = (session: FinanceSession, statement: LedgerStatement): number => {
  const account = financeAccount(session, statement.accountId)!
  if (statement.status === 'complete') return ledgerMinor(statement.opening, account.currency)!
  const previous = precedingStatements(session, statement).filter(item => item.status === 'complete').at(-1)
  return ledgerMinor(previous?.closing ?? account.opening, account.currency)!
}
export const statementContinuityBlocked = (session: FinanceSession, statement: LedgerStatement): boolean =>
  precedingStatements(session, statement).some(item => item.status !== 'complete')
  || Object.values(session.records.ledger.statements).some(item => item.id !== statement.id
    && item.accountId === statement.accountId && item.date >= statement.date && item.status === 'complete')

/** Reopening invalidates later completions in the same account, retaining every original completion in history. */
export const reopenedStatementChain = (session: FinanceSession, statement: LedgerStatement,
  reason: string, date: string): Record<string, LedgerStatement> =>
  Object.fromEntries(Object.values(session.records.ledger.statements).map(item => [item.id,
    item.accountId === statement.accountId && item.date >= statement.date && item.status === 'complete'
      ? { ...item, status: 'matching' as const, history: [...item.history, {
        date, reason, closing: item.closing, opening: item.opening, statementDate: item.date, actor: 'You',
        snapshot: structuredClone(item.snapshot),
      }] } : item]))
