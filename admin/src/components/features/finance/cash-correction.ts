import { financeField, type FinanceCommand, type FinanceMovement, type FinanceSession,
  type FinanceTransition } from './finance-records'
import { additionalLedgerMovement } from './ledger-record'
import { clearLedgerFields, financeAccount, financeMovement, financeMovements, ledgerAmount, ledgerDate,
  ledgerMinor, selectLedgerMovement, updateLedger } from './ledger-model'
import { ledgerDetailRoute } from './ledger-identity'
import { receiptForScreen } from './receipt-editor'

export type CashCorrection = {
  id: string; originalId: string; original: FinanceMovement; previousTotal: string
  correctedTotal: string; date: string; reason: string; movementId: string
}
export const correctionsFor = (session: FinanceSession, id: string): CashCorrection[] =>
  Object.values(session.records.ledger.corrections).filter(item => item.originalId === id)
export const correctionFields = (session: FinanceSession): Record<string, string> => {
  const ledger = session.records.ledger, review = ledger.correctionReview
  const original = review?.original ?? financeMovement(session, ledger.selectedMovementId)
  const total = review?.correctedTotal ?? (original
    ? ledgerAmount(-effectiveExpense(session, original), original.currency) : '')
  return { input_3227: review?.date ?? '2026-11-05', input_3228: total, input_3229: review?.reason ?? '' }
}
const effectiveExpense = (session: FinanceSession, original: FinanceMovement): number =>
  ledgerMinor(original.amount, original.currency)! + financeMovements(session)
    .filter(row => row.correctionOf === original.id)
    .reduce((sum, row) => sum + ledgerMinor(row.amount, row.currency)!, 0)
const failure = (session: FinanceSession): FinanceTransition => ({ destination: 'expense_correction',
  session: updateLedger(session, { error: { screen: 'expense_correction', key: 'correction' } }) })

export const reduceCashCorrection = (command: FinanceCommand, transition: FinanceTransition): FinanceTransition => {
  let { session, destination } = transition
  const { screen, nodeId = '' } = command
  let ledger = session.records.ledger
  if (nodeId === 'cash-receipt-correction') {
    const receipt = receiptForScreen(screen, session)
    if (!receipt.movementId) return { session, destination: screen }
    session = selectLedgerMovement(session, receipt.movementId,
      { kind: 'receipt', id: receipt.id, returnRoute: screen })
  }
  if (destination === 'expense_correction' && !['expense_correction_review', 'expense_correction'].includes(screen)
    || nodeId === 'cash-correction-another') {
    ledger = session.records.ledger
    const original = financeMovement(session, ledger.selectedMovementId)
    if (!original || Number(original.amount) >= 0
    || original.kind !== 'expense') return { session, destination: 'transactions' }
    session = updateLedger(clearLedgerFields(session, 'expense_correction'), {
      correctionReview: undefined, selectedCorrectionId: undefined,
      draftIds: { ...ledger.draftIds, expense_correction: `cash-correction-${original.id}-${ledger.nextId}` },
      nextId: ledger.nextId + 1, error: undefined,
    })
    const receipt = receiptForScreen(screen, session)
    if (nodeId === 'cash-receipt-correction' && receipt.values.currency.startsWith(original.currency)) session = {
      ...session, fields: { ...session.fields, 'expense_correction:input_3228': receipt.values.total },
    }
    destination = 'expense_correction'
  }
  ledger = session.records.ledger
  if (nodeId === 'button_3231') {
    const original = financeMovement(session, ledger.selectedMovementId), defaults = correctionFields(session)
    const value = (id: string) => financeField(session, screen, id, defaults[id])
    const correctedTotal = value('input_3228'), date = value('input_3227'), reason = value('input_3229').trim()
    const amount = original && ledgerMinor(correctedTotal, original.currency)
    const statementDates = Object.values(ledger.statements).filter(item => item.status === 'complete'
      && item.snapshot.some(row => row.id === original?.id)).map(item => item.date)
    if (!original || original.kind !== 'expense' || Number(original.amount) >= 0 || amount === undefined
      || amount < 0 || !reason || !ledgerDate(date) || date < original.date
      || statementDates.some(cutoff => date <= cutoff) || -effectiveExpense(session, original) === amount
      || !financeAccount(session, original.accountId ?? '')
    || financeAccount(session, original.accountId ?? '')!.archived) {
      return failure(session)
    }
    const id = ledger.draftIds.expense_correction ?? `cash-correction-${original.id}-${ledger.nextId}`
    const review: CashCorrection = { id, originalId: original.id, original: structuredClone(original),
      previousTotal: ledgerAmount(-effectiveExpense(session, original), original.currency), correctedTotal,
      date, reason, movementId: id }
    return { session: updateLedger(session, { correctionReview: review, error: undefined }),
      destination: ledger.corrections[id] ? 'expense_correction_done' : 'expense_correction_review' }
  }
  if (nodeId === 'button_3234') {
    const review = ledger.correctionReview
    if (!review) return failure(session)
    if (ledger.corrections[review.id]) return { session, destination: 'expense_correction_done' }
    const original = financeMovement(session, review.originalId)
    if (!original || JSON.stringify(original) !== JSON.stringify(review.original)
      || !financeAccount(session, original.accountId ?? '')
    || financeAccount(session, original.accountId ?? '')!.archived
      || ledgerAmount(-effectiveExpense(session, original),
    original.currency) !== review.previousTotal) return failure(session)
    const delta = ledgerMinor(review.previousTotal, original.currency)! - ledgerMinor(review.correctedTotal,
    original.currency)!
    session = additionalLedgerMovement(session, { ...original, id: review.movementId, date: review.date,
      amount: ledgerAmount(delta, original.currency), correctionOf: original.id, kind: 'adjustment',
      note: review.reason, importId: undefined, evidenceId: undefined, splits: undefined, locked: false,
      history: [`${review.date} · ${review.reason} · ${original.id}`] })
    if (!financeMovement(session, review.movementId)) return failure(session)
    session = updateLedger(session, { corrections: { ...ledger.corrections, [review.id]: structuredClone(review) },
      selectedCorrectionId: review.id, error: undefined })
    destination = 'expense_correction_done'
  }
  if (screen === 'expense_correction_done'
    && (nodeId === 'button_3236' || destination === 'expense_correction_review')) {
    const correction = ledger.corrections[ledger.selectedCorrectionId ?? '']
    if (correction) {
      session = selectLedgerMovement(session, correction.originalId, ledger.taskOrigin)
      destination = ledgerDetailRoute(correction.originalId)
    }
  }
  if (nodeId.startsWith('cash-correction-open:')) {
    const correction = ledger.corrections[nodeId.slice('cash-correction-open:'.length)]
    if (correction && financeMovement(session, correction.movementId)) {
      session = selectLedgerMovement(session, correction.movementId)
      destination = 'transaction'
    }
  }
  if (nodeId === 'cash-correction-original') {
    const movement = financeMovement(session, ledger.selectedMovementId)
    if (movement?.correctionOf && financeMovement(session, movement.correctionOf)) {
      session = updateLedger(selectLedgerMovement(session, movement.correctionOf), { movementOrigin: 'transactions' })
      destination = ledgerDetailRoute(movement.correctionOf)
    }
  }
  if (screen === 'expense_correction' && destination
    && !['expense_correction', 'expense_correction_review'].includes(destination)) {
    session = updateLedger(clearLedgerFields(session, screen), { correctionReview: undefined, error: undefined })
  }
  return { session, destination }
}
