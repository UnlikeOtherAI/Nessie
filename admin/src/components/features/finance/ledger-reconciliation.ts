import { financeField, type FinanceCommand, type FinanceMovement, type FinanceSession,
  type FinanceTransition } from './finance-records'
import { financeAccount, financeMovement, financeMovements, accountBalanceMinor, ledgerAmount, ledgerMinor,
  ledgerDate, ledgerFailure, updateLedger, clearLedgerFields, type LedgerStatement } from './ledger-model'
import { statementOpeningMinor, statementContinuityBlocked, reopenedStatementChain } from './ledger-statement-chain'
export { statementOpeningMinor, statementContinuityBlocked } from './ledger-statement-chain'

export const ledgerMatchIds: Record<string, string> = { checkbox_2646: 'rent', checkbox_2647: 'oak014',
  checkbox_2648: 'paper-refund', checkbox_2649: 'office', checkbox_2650: 'office-refund', checkbox_2651: 'power-original' }
export const reconciliationAccountId = (session: FinanceSession, screen: string): string =>
  screen.includes('_card') ? 'card' : screen.includes('_eur') ? 'eur' : session.records.ledger.selectedAccountId
const statementRoute = (accountId: string): string => ['card', 'eur'].includes(accountId)
  ? `statement_${accountId}` : 'statement'
export const statementCandidates = (session: FinanceSession, statement: LedgerStatement): FinanceMovement[] =>
  statement.status === 'complete' ? statement.snapshot : financeMovements(session).filter(item =>
    item.accountId === statement.accountId && item.date <= statement.date
    && !Object.values(session.records.ledger.statements).some(previous => previous.id !== statement.id
      && previous.accountId === statement.accountId && previous.date < statement.date && previous.status === 'complete'
      && previous.snapshot.some(row => row.id === item.id)))
export const selectedStatement = (session: FinanceSession, accountId?: string): LedgerStatement => {
  const ledger = session.records.ledger
  const selected = ledger.statements[ledger.selectedStatementId]
  const stored = accountId ? selected?.accountId === accountId ? selected
    : Object.values(ledger.statements).filter(item => item.accountId === accountId).at(-1) : selected
  if (stored) return stored
  const account = financeAccount(session, accountId ?? 'main')!
  const date = account.date > '2026-11-03' ? account.date : '2026-11-03'
  const initial: LedgerStatement = { id: account.id === 'main' ? 'statement-november' : `statement-${account.id}`,
    accountId: account.id, date,
    closing: ledgerAmount(accountBalanceMinor(session, account.id, date), account.currency),
    opening: '0.00', status: 'matching', selected: [], snapshot: [], history: [] }
  const candidates = statementCandidates(session, initial)
  initial.opening = ledgerAmount(statementOpeningMinor(session, initial), account.currency)
  initial.selected = candidates.filter(item => item.id !== 'paper-refund').map(item => item.id)
  return initial
}
export const statementSelectedIds = (session: FinanceSession, statement: LedgerStatement): string[] => {
  if (statement.status === 'complete') return statement.snapshot.map(item => item.id)
  return statementCandidates(session, statement).filter(item => {
    const control = Object.keys(ledgerMatchIds).find(key => ledgerMatchIds[key] === item.id) ?? `ledger-match-${item.id}`
    const initial = String(statement.selected.includes(item.id))
    return (session.records.ledger.selectedStatementId === statement.id
      ? financeField(session, 'reconcile_match', control, initial) : initial) === 'true'
  }).map(item => item.id)
}
export const statementDifference = (session: FinanceSession, statement = selectedStatement(session)): number => {
  const currency = financeAccount(session, statement.accountId)!.currency
  const selected = statementSelectedIds(session, statement)
  return ledgerMinor(statement.closing, currency)! - statementOpeningMinor(session, statement)
    - statementCandidates(session, statement).filter(item => selected.includes(item.id))
      .reduce((sum, item) => sum + ledgerMinor(item.amount, currency)!, 0)
}
export const ledgerReconciliationFields = (screen: string, session: FinanceSession): Record<string, string> => {
  if (screen === 'reconcile_reopen') return { input_902:
    session.records.ledger.correctionRequest ? ''
      : `Correct ${financeMovement(session, session.records.ledger.selectedMovementId)?.payee ?? 'the transaction'}` }
  const entry = setup[screen]
  if (entry) {
    const account = financeAccount(session, reconciliationAccountId(session, screen))!
    const date = account.date > '2026-11-03' ? account.date : '2026-11-03'
    return { [entry.date]: date,
      [entry.amount]: ledgerAmount(accountBalanceMinor(session, account.id, date), account.currency) }
  }
  if (screen !== 'reconcile_match') return {}
  const statement = selectedStatement(session, reconciliationAccountId(session, screen))
  return Object.fromEntries(statementCandidates(session, statement).map(item => [
    Object.keys(ledgerMatchIds).find(key => ledgerMatchIds[key] === item.id) ?? `ledger-match-${item.id}`,
    String(statementSelectedIds(session, statement).includes(item.id)),
  ]))
}
const storeStatement = (session: FinanceSession, statement: LedgerStatement): FinanceSession => updateLedger(session,
  { statements: { ...session.records.ledger.statements, [statement.id]: statement }, selectedStatementId: statement.id,
    error: undefined })
const setup: Record<string, { accountId: string; date: string; amount: string; button: string }> = {
  reconcile: { accountId: 'main', date: 'input_829', amount: 'input_830', button: 'button_834' },
  reconcile_card: { accountId: 'card', date: 'input_1854', amount: 'input_1855', button: 'button_1856' },
  reconcile_eur: { accountId: 'eur', date: 'input_1845', amount: 'input_1846', button: 'button_1847' },
}
export const reduceLedgerReconciliation = (command: FinanceCommand, result: FinanceTransition): FinanceTransition => {
  let { session, destination } = result
  const { screen, nodeId } = command
  const entry = setup[screen]
  if (entry && nodeId === entry.button) {
    const account = financeAccount(session, reconciliationAccountId(session, screen))!
    const date = financeField(session, screen, entry.date, ledgerReconciliationFields(screen, session)[entry.date])
    const closing = financeField(session, screen, entry.amount,
      ledgerReconciliationFields(screen, session)[entry.amount])
    if (!ledgerDate(date)) return ledgerFailure(session, screen, 'date')
    if (ledgerMinor(closing, account.currency) === undefined) return ledgerFailure(session, screen, 'amount')
    const previous = Object.values(session.records.ledger.statements).find(item => item.accountId === account.id
      && item.date === date) ?? selectedStatement(session, account.id)
    if (previous.status === 'complete' && previous.date === date && previous.closing === closing) {
      return { session: updateLedger(session, { selectedStatementId: previous.id }),
        destination: statementRoute(account.id) }
    }
    const covering = Object.values(session.records.ledger.statements).filter(item => item.accountId === account.id
      && item.status === 'complete' && item.date >= date).sort((a, b) => a.date.localeCompare(b.date))[0]
    if (covering) return { ...ledgerFailure(session, screen, 'closedPeriod'), session: updateLedger(session, {
      error: { screen, key: 'closedPeriod' }, correctionRequest: { screen, statementId: covering.id } }) }
    const id = previous.status === 'complete' || previous.date !== date
      ? `statement-${account.id}-${session.records.ledger.nextId}` : previous.id
    let statement: LedgerStatement = { ...previous, id, date, closing, status: 'matching',
      snapshot: id === previous.id ? previous.snapshot : [],
      history: id === previous.id ? previous.history : [], selected: [] }
    const candidates = statementCandidates(session, statement)
    statement = { ...statement, opening: ledgerAmount(statementOpeningMinor(session, statement), account.currency),
    selected: candidates.filter(item => item.id !== 'paper-refund' || account.id !== 'main').map(item => item.id) }
    const clean = clearLedgerFields(session, 'reconcile_match')
    if (screen !== 'reconcile' && statementDifference(clean, statement) !== 0) {
      return ledgerFailure(session, screen, 'difference')
    }
    session = storeStatement(clean, statement)
    if (id !== previous.id) session = updateLedger(session, { nextId: session.records.ledger.nextId + 1 })
  }
  const commandAccount = reconciliationAccountId(session, screen)
  let statement = selectedStatement(session, commandAccount)
  if (screen === 'reconcile_difference' && nodeId === 'button_1840'
    || screen === 'reconcile_match' && nodeId === 'button_2652') {
    const candidates = statementCandidates(session, statement)
    if (statement.status === 'complete') return { session, destination: 'statement' }
    if (screen === 'reconcile_difference' && !candidates.some(item => item.id === 'paper-refund')) {
      return ledgerFailure(session, screen, 'review')
    }
    session = { ...session, fields: { ...session.fields, 'reconcile_match:checkbox_2648': 'true' } }
  }
  if (screen === 'reconcile_match' && ['button_2652', 'button_2653', 'button_2654'].includes(nodeId ?? '')
    || screen === 'reconcile_difference' && nodeId === 'button_1840') {
    if (statement.status === 'complete') return { session, destination: 'statement' }
    statement = { ...statement, selected: statementSelectedIds(session, statement),
      status: nodeId === 'button_2653' ? 'paused' : 'matching' }
    session = storeStatement(session, statement)
    if (destination === 'reconcile_ready' && statementDifference(session, statement) !== 0) destination = 'reconcile_match'
  }
  if (['button_869', 'button_1858', 'button_1849'].includes(nodeId ?? '')) {
    if (statement.status === 'complete') return { session, destination: statementRoute(statement.accountId) }
    if (statementContinuityBlocked(session, statement)) return ledgerFailure(session, screen, 'continuity')
    if (statementDifference(session, statement) !== 0) return ledgerFailure(session,
      screen === 'reconcile_card_ready' ? 'reconcile_card'
        : screen === 'reconcile_eur_ready' ? 'reconcile_eur' : 'reconcile_match', 'difference')
    const selected = statementSelectedIds(session, statement)
    const opening = ledgerAmount(statementOpeningMinor(session, statement),
      financeAccount(session, statement.accountId)!.currency)
    statement = { ...statement, opening, status: 'complete', selected,
      snapshot: statementCandidates(session, statement).filter(item => selected.includes(item.id))
        .map(item => structuredClone(item)) }
    session = storeStatement(session, statement)
  }
  if (screen === 'reconcile_reopen' && ['button_903', 'button_3237'].includes(nodeId ?? '')) {
    const movement = financeMovement(session, session.records.ledger.selectedMovementId)
    const reason = financeField(session, screen, 'input_902', ledgerReconciliationFields(screen, session).input_902).trim()
    if (!reason) return ledgerFailure(session, screen, 'required')
    if (statement.status === 'complete') {
      session = updateLedger(clearLedgerFields(session, 'reconcile_match'), {
        statements: reopenedStatementChain(session, statement, reason, new Date().toISOString()), error: undefined })
    }
    const request = session.records.ledger.correctionRequest
    if (request) {
      destination = request.screen
      session = updateLedger(session, { correctionRequest: undefined })
      return { session, destination }
    }
    if (nodeId === 'button_3237' && movement?.transferId) {
      const submissions = { ...session.records.ledger.submissions }
      delete submissions.transfer_new
      session = updateLedger(clearLedgerFields(session, 'transfer_new'), {
        selectedTransferId: movement.transferId, transferReview: session.records.ledger.transfers[movement.transferId],
        draftIds: { ...session.records.ledger.draftIds, transfer_new: movement.transferId }, submissions,
      })
      destination = 'transfer_new'
    }
  }
  if (screen === 'statements' && nodeId === 'button_6713') session = clearLedgerFields(session, 'reconcile')
  // These flags are compatibility projections for other existing record domains, never authorities.
  const main = Object.values(session.records.ledger.statements).some(item => item.accountId === 'main'
    && item.status === 'complete' && item.snapshot.some(row => row.id === 'office'))
  session = { ...session, state: { ...session.state, november_reconciled: main } }
  return { session, destination }
}

export const accountUnreconciledCount = (session: FinanceSession, accountId: string): number => {
  return financeMovements(session).filter(item => item.accountId === accountId
    && !Object.values(session.records.ledger.statements).some(previous => previous.status === 'complete'
      && previous.snapshot.some(row => row.id === item.id))).length
}
export const ledgerMatchingLabel = (session: FinanceSession): 'matchRefund' | 'reviewMatching' => {
  const statement = selectedStatement(session, session.records.ledger.selectedAccountId)
  return statementCandidates(session, statement).some(item => item.id === 'paper-refund')
    && !statementSelectedIds(session, statement).includes('paper-refund') ? 'matchRefund' : 'reviewMatching'
}
