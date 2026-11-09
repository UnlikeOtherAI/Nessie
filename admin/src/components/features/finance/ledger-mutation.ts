import type { FinanceCommand, FinanceMovement, FinanceSession, FinanceTransition } from './finance-records'
import { financeAccount, financeMovement, ledgerAmount, ledgerDate, ledgerMinor, updateLedger,
  type LedgerStatement, type LedgerTransfer } from './ledger-model'
import { cashMutationBlocked } from './cash-allocation-policy'
import { associateReceiptMovement, receiptsForMovement } from './receipt-model'

export type LedgerMutationIssue = { key: 'pairedTransfer' | 'closedPeriod' | 'allocations' | 'review'
  movementId?: string; statementId?: string; transferId?: string }
export type LedgerCorrectionRequest = { screen: string; statementId: string; movementId?: string; transferId?: string }

/** A completed statement owns its account's period, including entries not yet recorded or matched. */
export const completedPeriod = (session: FinanceSession, movement: FinanceMovement): LedgerStatement | undefined =>
  Object.values(session.records.ledger.statements).filter(item => item.status === 'complete'
    && item.accountId === movement.accountId && item.date >= movement.date)
    .sort((a, b) => a.date.localeCompare(b.date))[0]

export const movementLocked = (session: FinanceSession, id: string): boolean => {
  const movement = financeMovement(session, id)
  return Boolean(movement && (movement.locked || completedPeriod(session, movement)))
}
const reject = (session: FinanceSession, issue: LedgerMutationIssue): FinanceSession =>
  updateLedger(session, { mutationIssue: issue })
const changed = (current: FinanceMovement | undefined, next: FinanceMovement): boolean => {
  if (!current) return !next.deleted
  const comparable = (row: FinanceMovement) => JSON.stringify({ ...row, revision: undefined, history: undefined })
  return comparable(current) !== comparable(next)
}
const issueFor = (session: FinanceSession, rows: FinanceMovement[]): LedgerMutationIssue | undefined => {
  for (const row of rows) {
    const current = financeMovement(session, row.id, true)
    if (!changed(current, row)) continue
    const period = current && !current.deleted ? completedPeriod(session, current) : undefined
    const affected = period ?? (!row.deleted ? completedPeriod(session, row) : undefined)
    if (affected || current?.locked) return { key: affected ? 'closedPeriod' : 'review', movementId: row.id,
      statementId: affected?.id, transferId: current?.transferId ?? row.transferId }
    if (cashMutationBlocked(session, row)) return { key: 'allocations', movementId: row.id }
    const account = financeAccount(session, row.accountId ?? '')
    if (!account || row.currency !== account.currency || ledgerMinor(row.amount, row.currency) === undefined
      || !ledgerDate(row.date)) return { key: 'review', movementId: row.id }
  }
}
/** Private atomic writer. Every exported mutation validates the whole operation before reaching it. */
const writeRows = (session: FinanceSession, rows: FinanceMovement[]): FinanceSession => {
  if (!rows.some(row => changed(financeMovement(session, row.id, true), row))) return session
  const movements = { ...session.records.movements }
  let next = session
  for (const row of rows) {
    if (!changed(financeMovement(session, row.id, true), row)) continue
    movements[row.id] = { ...structuredClone(row),
      revision: (financeMovement(session, row.id, true)?.revision ?? 0) + 1 }
    if (row.deleted) for (const receipt of receiptsForMovement(next, row.id)) {
      next = associateReceiptMovement(next, receipt.id, undefined)
    }
  }
  return { ...next, records: { ...next.records, movements } }
}
export const commitLedgerMovement = (session: FinanceSession, movement: FinanceMovement): FinanceSession => {
  if (session.records.ledger.mutationIssue) return session
  const current = financeMovement(session, movement.id, true)
  const owner = current?.transferId ?? movement.transferId
    ?? Object.values(session.records.ledger.transfers).find(item => item.movementIds.includes(movement.id))?.id
  if (owner || movement.kind === 'transfer') return reject(session, { key: 'pairedTransfer',
    movementId: movement.id, transferId: owner })
  const issue = issueFor(session, [movement])
  return issue ? reject(session, issue) : writeRows(session, [movement])
}
export const commitLedgerTransferRecord = (session: FinanceSession, transfer: LedgerTransfer): FinanceSession => {
  if (session.records.ledger.mutationIssue) return session
  const from = financeAccount(session, transfer.fromId), to = financeAccount(session, transfer.toId)
  if (!from || !to || from.id === to.id || from.archived || to.archived || !ledgerDate(transfer.date)) {
    return reject(session, { key: 'review', transferId: transfer.id })
  }
  const sent = ledgerMinor(transfer.sent, from.currency), received = ledgerMinor(transfer.received, to.currency)
  const fee = ledgerMinor(transfer.fee, from.currency)
  if (sent === undefined || sent <= 0 || received === undefined || received <= 0 || fee === undefined || fee < 0
    || from.currency === to.currency && sent !== received) return reject(session, { key: 'review', transferId: transfer.id })
  const retained = session.records.ledger.transfers[transfer.id]
  if (retained?.retired) return reject(session, { key: 'review', transferId: transfer.id })
  const legs: Pick<FinanceMovement, 'id' | 'accountId' | 'account' | 'currency' | 'amount' | 'kind' | 'category' | 'deleted'>[] = [
    { id: `${transfer.id}-out`, accountId: from.id, account: from.name, currency: from.currency,
      amount: ledgerAmount(-sent, from.currency), kind: 'transfer', category: 'Transfer' },
    { id: `${transfer.id}-in`, accountId: to.id, account: to.name, currency: to.currency,
      amount: ledgerAmount(received, to.currency), kind: 'transfer', category: 'Transfer' },
    { id: `${transfer.id}-fee`, accountId: from.id, account: from.name, currency: from.currency,
      amount: ledgerAmount(-fee, from.currency), kind: 'fee', category: 'Fees', deleted: fee === 0 },
  ]
  const rows: FinanceMovement[] = legs.map(row => ({ ...row, payee: `${from.name} → ${to.name}`, date: transfer.date,
    reference: transfer.reference ?? transfer.id, note: transfer.note, tags: transfer.tags, transferId: transfer.id,
    history: [`Linked transfer ${transfer.id}`] }))
  // A changed account/date must also check the old legs, including a fee being removed.
  const issue = issueFor(session, rows)
  if (issue) return reject(session, { ...issue, transferId: transfer.id })
  const next = writeRows(session, rows)
  return updateLedger(next, { transfers: { ...next.records.ledger.transfers, [transfer.id]: {
    ...structuredClone(transfer), movementIds: rows.filter(row => !row.deleted).map(row => row.id) } },
  selectedTransferId: transfer.id, selectedMovementId: `${transfer.id}-out`, error: undefined })
}
export const retireLedgerTransfer = (session: FinanceSession, id: string): FinanceSession => {
  if (session.records.ledger.mutationIssue) return session
  const transfer = session.records.ledger.transfers[id]
  if (!transfer || transfer.retired) return session
  const rows = transfer.movementIds.map(key => financeMovement(session, key, true))
  if (rows.some(row => !row || row.transferId !== id)) return reject(session, { key: 'review', transferId: id })
  const tombstones = rows.map(row => ({ ...row!, deleted: true }))
  const issue = issueFor(session, tombstones)
  if (issue) return reject(session, { ...issue, transferId: id })
  const next = writeRows(session, tombstones)
  return updateLedger(next, { transfers: { ...next.records.ledger.transfers, [id]: { ...transfer, retired: true } } })
}

/** Roll back the whole composed command if any cash writer refused it; never retain a false success receipt. */
export const finalizeLedgerMutation = (current: FinanceSession, result: FinanceTransition,
  command: FinanceCommand): FinanceTransition => {
  const issue = result.session.records.ledger.mutationIssue
  if (!issue) return result
  return { destination: command.screen, session: updateLedger(current, { mutationIssue: undefined,
    error: { screen: command.screen, key: issue.key },
    correctionRequest: issue.statementId ? { screen: command.screen, statementId: issue.statementId,
      movementId: issue.movementId, transferId: issue.transferId } : undefined,
    ...issue.transferId ? { selectedTransferId: issue.transferId } : {},
  }) }
}
