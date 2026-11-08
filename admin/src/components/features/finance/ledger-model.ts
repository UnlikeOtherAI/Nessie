import type { FinanceMovement, FinanceSession } from './finance-records'
import type { CashCorrection } from './cash-correction'
import { cashMutationBlocked } from './cash-allocation-policy'
import { associateReceiptMovement, receiptsForMovement } from './receipt-model'

export type LedgerAccount = {
  id: string; name: string; type: string; currency: string; parentId?: string
  opening: string; date: string; archived: boolean; creditLimit?: string
}
export type LedgerTransfer = {
  id: string; fromId: string; toId: string; sent: string; received: string; fee: string; date: string
  movementIds: string[]
}
export type LedgerImport = {
  id: string; source: string; accountId: string; status: 'review' | 'committed' | 'undone'
  rows: FinanceMovement[]; movementIds: string[]; removedIds: string[]; resultRoute: string
  mapping: Record<string, string>; exclusions: { row: string; reason: string }[]
}
export type LedgerStatement = {
  id: string; accountId: string; date: string; closing: string; opening: string
  status: 'matching' | 'paused' | 'complete'; selected: string[]
  snapshot: FinanceMovement[]
  history: { date: string; reason: string; closing: string; actor: string; snapshot: FinanceMovement[] }[]
}
export type LedgerRecords = {
  accounts: Record<string, LedgerAccount>; transfers: Record<string, LedgerTransfer>
  imports: Record<string, LedgerImport>; statements: Record<string, LedgerStatement>
  selectedMovementId: string; selectedAccountId: string; selectedTransferId: string; movementOrigin?: string
  selectedImportId?: string; selectedStatementId: string; childAccountId?: string
  nextId: number; draftIds: Record<string, string>; submissions: Record<string, string>; cancelledDraftIds: string[]
  transferReview?: LedgerTransfer; importReview?: LedgerImport; splitDraft?: FinanceMovement
  taskOrigin?: { kind: 'receipt' | 'schedule' | 'allocation'; id: string; returnRoute: string }
  corrections: Record<string, CashCorrection>; correctionReview?: CashCorrection; selectedCorrectionId?: string
  mappings: Record<string, { name: string; fields: Record<string, string> }>
  error?: { screen: string; key: 'required' | 'amount' | 'date' | 'account' | 'split' | 'difference' | 'review' | 'mapping'
    | 'allocations' | 'correction' }
}
export const ledgerMappingDefaults: Record<string, string> = { select_1209: 'Booking date', select_1210: 'DD/MM/YYYY',
  select_1212: 'Amount', select_1213: 'Full stop: 120.50', select_1215: 'Description', select_1216: 'Reference' }
const account = (id: string, name: string, currency: string, opening: string,
  type = 'Bank', archived = false): LedgerAccount => ({ id, name, currency, type, archived,
  // Calibrate the starting balance once; all later balances sum the same committed movements.
  opening: ledgerAmount(ledgerMinor(opening, currency)! - seededFinanceMovements.filter(row => row.accountId === id)
    .reduce((sum, row) => sum + ledgerMinor(row.amount, currency)!, 0), currency),
  date: '2026-10-01', parentId: 'business' })
export const initialLedgerRecords = (): LedgerRecords => ({
  accounts: {
    main: account('main', 'Main account', 'GBP', '12345.67'),
    card: { ...account('card', 'Company card', 'GBP', '-685.20', 'Credit card'), creditLimit: '5000.00' },
    eur: account('eur', 'Euro account', 'EUR', '2300.00'),
    reserve: account('reserve', 'Reserve bank', 'GBP', '0.00'),
    'old-cash': account('old-cash', 'Old cash box', 'GBP', '0.00', 'Cash', true),
    'old-eur': account('old-eur', 'Old EUR wallet', 'EUR', '0.00', 'Cash', true),
  }, transfers: { 'transfer-october': { id: 'transfer-october', fromId: 'main', toId: 'eur', sent: '100.00',
    received: '115.00', fee: '2.50', date: '2026-10-31',
    movementIds: ['transfer-october-out', 'transfer-october-in', 'transfer-october-fee'] } },
  imports: {}, statements: initialLedgerStatements(), selectedMovementId: 'office', selectedAccountId: 'main',
  movementOrigin: 'transactions',
  selectedTransferId: 'transfer-october', selectedStatementId: 'statement-november',
  nextId: 1, draftIds: {}, submissions: {}, cancelledDraftIds: [], corrections: {},
  mappings: { 'Main bank CSV': { name: 'Main bank CSV', fields: { ...ledgerMappingDefaults } } },
})
const seed = (id: string, payee: string, date: string, amount: string, accountId: string,
  category: string, reference = '', tags = 'November'): FinanceMovement => ({
  id, payee, date, amount, accountId, account: accountId === 'card' ? 'Company card'
    : accountId === 'eur' ? 'Euro account' : 'Main account',
  currency: accountId === 'eur' ? 'EUR' : 'GBP', category, reference, tags,
  kind: Number(amount) < 0 ? 'expense' : category === 'Client income' ? 'income' : 'refund', revision: 0,
})
/** Immutable seed plus keyed committed overrides is the sole cash ledger. */
export const seededFinanceMovements: readonly FinanceMovement[] = [
  { ...seed('office', 'OfficeLab', '2026-11-02', '-120.00', 'main', 'Office supplies', 'OL-1082', 'Studio, November'),
    note: 'Paper for studio', location: 'OfficeLab, London', evidenceId: 'office' },
  seed('rent', 'Studio rent', '2026-11-01', '-800.00', 'main', 'Rent', '', 'Studio, November'),
  seed('oak014', 'Oak & Co', '2026-11-01', '450.00', 'main', 'Client income', 'INV-014'),
  seed('paper-refund', 'Paper Depot refund', '2026-11-01', '24.60', 'main', 'Office supplies', '', 'Studio, November'),
  seed('office-refund', 'OfficeLab refund', '2026-11-03', '12.00', 'main', 'Office supplies', '', 'Studio, November'),
  seed('power-original', 'Studio Power', '2026-11-03', '-100.00', 'main', 'Utilities', 'SP224A', 'Studio, November'),
  { ...seed('harbour', 'Harbour Cafe', '2026-11-01', '-24.60', 'card', 'Meals'), evidenceId: 'harbour' },
  seed('eur-cloud', 'Euro cloud services', '2026-11-02', '-29.00', 'eur', 'Software'),
  seed('harbour-income', 'Harbour Studio', '2026-10-28', '300.00', 'main', 'Client income', '', ''),
  { ...seed('transfer-october-out', 'Main → Euro account', '2026-10-31', '-100.00', 'main', 'Transfer', '', ''),
    kind: 'transfer', transferId: 'transfer-october' },
  { ...seed('transfer-october-in', 'Main → Euro account', '2026-10-31', '115.00', 'eur', 'Transfer', '', ''),
    kind: 'transfer', transferId: 'transfer-october' },
  { ...seed('transfer-october-fee', 'Transfer fee', '2026-10-31', '-2.50', 'main', 'Fees', '', ''),
    kind: 'fee', transferId: 'transfer-october' },
  seed('travel-train', 'Train', '2026-10-05', '-28.00', 'main', 'Travel', '', 'Travel'),
  seed('travel-bus', 'Bus', '2026-10-18', '-15.00', 'main', 'Travel', '', 'Travel'),
  seed('travel-taxi', 'Taxi', '2026-10-22', '-14.00', 'card', 'Travel', '', 'Travel'),
]
const initialLedgerStatements = (): Record<string, LedgerStatement> => ({
  'statement-october': { id: 'statement-october', accountId: 'main', date: '2026-10-31', closing: '12879.07',
    opening: '12724.57', status: 'complete', selected: seededFinanceMovements.filter(item =>
      item.accountId === 'main' && item.date < '2026-11-01').map(item => item.id),
    snapshot: seededFinanceMovements.filter(item => item.accountId === 'main' && item.date < '2026-11-01')
      .map(item => structuredClone(item)), history: [] },
  'statement-november': { id: 'statement-november', accountId: 'main', date: '2026-11-03', closing: '12345.67',
    opening: '12879.07', status: 'matching', selected: ['rent', 'oak014', 'office', 'office-refund', 'power-original'],
    snapshot: [], history: [] },
})
export const financeAccounts = (session: FinanceSession): LedgerAccount[] =>
  Object.values(session.records.ledger.accounts)
export const financeAccount = (session: FinanceSession, id: string): LedgerAccount | undefined =>
  session.records.ledger.accounts[id]
export const movementAccountId = (session: FinanceSession, movement: FinanceMovement): string | undefined =>
  movement.accountId ?? financeAccounts(session).find(item => item.name === movement.account)?.id
    ?? ({ 'Main account': 'main', 'Company card': 'card', 'Euro account': 'eur' }[movement.account])
export const financeMovements = (session: FinanceSession, includeDeleted = false): FinanceMovement[] => {
  const merged = { ...Object.fromEntries(seededFinanceMovements.map(item => [item.id, item])),
    ...session.records.movements }
  return Object.values(merged).filter(item => includeDeleted || !item.deleted).map(item => ({ ...item,
    kind: item.kind ?? (item.transferId ? 'transfer' : Number(item.amount) < 0 ? 'expense'
      : item.category === 'Client income' ? 'income' : 'refund'),
    accountId: movementAccountId(session, item),
    account: financeAccount(session, movementAccountId(session, item) ?? '')?.name ?? item.account,
  }))
}
export const financeMovement = (session: FinanceSession, id: string,
  includeDeleted = false): FinanceMovement | undefined =>
  financeMovements(session, includeDeleted).find(item => item.id === id)
export const currencyPrecision = (currency: string): number => currency === 'KWD' ? 3 : currency === 'JPY' ? 0 : 2
/** No exponent, NaN, Infinity, partial parsing or fractional minor units. */
export const ledgerMinor = (value: string, currency = 'GBP'): number | undefined => {
  const precision = currencyPrecision(currency)
  if (!new RegExp(`^-?\\d+(?:\\.\\d{1,${precision || 1}})?$`).test(value.trim())) return undefined
  if (!precision && value.includes('.')) return undefined
  const minor = Number(value) * 10 ** precision
  return Number.isSafeInteger(Math.round(minor)) && Math.abs(minor - Math.round(minor)) < 0.000001
    ? Math.round(minor) : undefined
}
export const ledgerAmount = (minor: number, currency = 'GBP'): string =>
  (minor / 10 ** currencyPrecision(currency)).toFixed(currencyPrecision(currency))
export const ledgerDate = (value: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value
export const accountBalanceMinor = (session: FinanceSession, id: string, cutoff = '9999-12-31'): number => {
  const item = financeAccount(session, id)
  if (!item) return 0
  if (cutoff < item.date) return 0
  return ledgerMinor(item.opening, item.currency)! + financeMovements(session)
    .filter(row => movementAccountId(session, row) === id && row.date <= cutoff)
    .reduce((sum, row) => sum + (ledgerMinor(row.amount, row.currency) ?? 0), 0)
}
export const updateLedger = (session: FinanceSession, patch: Partial<LedgerRecords>): FinanceSession => ({
  ...session, records: { ...session.records, ledger: { ...session.records.ledger, ...patch } },
})
/** Canonical selection, including a missing route identity so it cannot reveal an ambient record. */
export const selectLedgerMovement = (session: FinanceSession, id: string,
  origin?: LedgerRecords['taskOrigin']): FinanceSession => ({
  ...updateLedger(session, { selectedMovementId: id, taskOrigin: origin,
    ...origin ? { movementOrigin: origin.returnRoute } : {} }),
  state: { ...session.state, finance_movement: id },
})
export const commitLedgerMovement = (session: FinanceSession, movement: FinanceMovement): FinanceSession => {
  if (cashMutationBlocked(session, movement)) return session
  let next = { ...session, records: { ...session.records, movements: { ...session.records.movements,
    [movement.id]: { ...structuredClone(movement),
      revision: (financeMovement(session, movement.id)?.revision ?? 0) + 1 } } } }
  if (movement.deleted) for (const receipt of receiptsForMovement(session, movement.id)) {
    next = associateReceiptMovement(next, receipt.id, undefined)
  }
  return next
}
export const ledgerFailure = (session: FinanceSession, screen: string,
  key: NonNullable<LedgerRecords['error']>['key']) => ({ session: updateLedger(session, { error: { screen, key } }),
  destination: screen })
export const clearLedgerFields = (session: FinanceSession, screen: string): FinanceSession => ({ ...session,
  fields: Object.fromEntries(Object.entries(session.fields).filter(([key]) => !key.startsWith(`${screen}:`))),
  savedFields: Object.fromEntries(Object.entries(session.savedFields).filter(([key]) => !key.startsWith(`${screen}:`))),
})
export const ledgerDraftId = (session: FinanceSession, screen: string): string =>
  session.records.ledger.draftIds[screen] ?? `ledger-${screen}-${session.records.ledger.nextId}`
export const finishLedgerDraft = (session: FinanceSession, screen: string, id: string): FinanceSession =>
  updateLedger(session, { draftIds: { ...session.records.ledger.draftIds, [screen]: id },
    submissions: { ...session.records.ledger.submissions, [screen]: id }, error: undefined })
