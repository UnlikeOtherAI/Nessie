import { financeField, type FinanceCommand, type FinanceMovement, type FinanceSession,
  type FinanceTransition } from './finance-records'
import { financeAccount, financeAccounts, financeMovement, financeMovements, ledgerDate, ledgerDraftId,
  ledgerFailure, ledgerMinor,
  updateLedger, commitLedgerMovement, clearLedgerFields, ledgerMappingDefaults, type LedgerImport } from './ledger-model'
import { ledgerAccountFromOption, ledgerAccountOption } from './ledger-transactions'
import { receiptsForMovement } from './receipt-model'
import { cashMutationBlocked } from './cash-allocation-policy'

export { ledgerMappingDefaults } from './ledger-model'
export const ledgerImportFields = (screen: string, session: FinanceSession): Record<string, string> => {
  if (screen !== 'import_upload') return {}
  const account = financeAccounts(session).find(item => ['main', 'eur'].includes(item.id) && !item.archived)
  return { select_1204: account ? ledgerAccountOption(session, account.id) : '' }
}
export const ledgerMappingFields = (session: FinanceSession): Record<string, string> => Object.fromEntries(
  Object.entries(ledgerMappingDefaults).map(([id, value]) => [id, financeField(session, 'import_mapping', id, value)]))
const importSeeds = [
  ['cleaners', 'Studio Cleaners', '2026-11-03', '-64.00', 'Cleaning'],
  ['windows', 'Window Care', '2026-11-03', '-36.00', 'Other expenses'],
  ['repairs', 'Desk Repairs', '2026-11-02', '-85.00', 'Other expenses'],
  ['printer', 'Printer Supplies', '2026-11-02', '-42.00', 'Office supplies'],
  ['insurance', 'Studio Insurance', '2026-11-01', '-90.00', 'Insurance'],
] as const
const importResults: Record<string, string> = { button_1273: 'import_result', button_3247: 'import_result_corrected',
  button_3254: 'import_duplicate_done', button_3484: 'import_excluded_done', button_2258: 'import_eur_done' }
export const ledgerImportDate = (session: FinanceSession, iso: string): string => {
  const format = ledgerMappingFields(session).select_1210
  // The finite sample exposes the same source text, e.g. 03/11/2026, for every format choice.
  if (format === 'YYYY-MM-DD') return ''
  return format === 'MM/DD/YYYY' ? `${iso.slice(0, 4)}-${iso.slice(8)}-${iso.slice(5, 7)}` : iso
}
export const reviewedLedgerImport = (session: FinanceSession, variant: string): LedgerImport => {
  const id = ledgerDraftId(session, 'import_upload')
  const eur = variant === 'button_2258' || financeField(session, 'import_upload', 'select_1204',
    ledgerImportFields('import_upload', session).select_1204) === ledgerAccountOption(session, 'eur')
  const account = financeAccount(session, eur ? 'eur' : 'main')!
  const make = (key: string, payee: string, date: string, amount: string, category: string,
    reference = `NOV-${key}`): FinanceMovement => ({ id: `${id}-${key}`, payee, date, amount, category,
    reference, accountId: account.id, account: account.name, currency: account.currency, importId: id,
    kind: Number(amount) < 0 ? 'expense' : 'income', tags: 'November',
    history: [`Imported from ${financeField(session, 'import_upload', 'upload_1206', 'november.csv')} · row ${key}`] })
  const rows = eur ? [make('eur', 'Euro cloud services', '2026-11-02', '-29.00', 'Software', 'EUR-29')]
    : importSeeds.map(([key, payee, date, amount, category]) =>
      make(key, payee, ledgerImportDate(session, date), amount, category))
  if (!eur && variant === 'button_3247') rows.push(make('unknown', 'Unknown payee',
    financeField(session, 'import_errors', 'input_1254', '2026-11-03'), '-18.00', 'Other expenses'))
  if (!eur && variant === 'button_3254') rows.push(make('office-separate', 'OfficeLab',
    ledgerImportDate(session, '2026-11-02'), '-120.00', 'Office supplies', 'OL-1082-B'))
  const existing = financeMovements(session)
  const duplicates = rows.filter(row => existing.some(item => item.accountId === row.accountId
    && item.reference === row.reference))
  return { id, source: financeField(session, 'import_upload', 'upload_1206', 'november.csv'), accountId: account.id,
    status: 'review', rows: rows.filter(row => !duplicates.includes(row)), movementIds: [], removedIds: [],
    resultRoute: importResults[variant] ?? 'import_result',
    mapping: ledgerMappingFields(session), exclusions: [...eur ? [] : [
      { row: 'INV-014', reason: 'Existing transaction retained; duplicate source row excluded' },
      ...variant === 'button_3254' ? [] : [{ row: 'OL-1082', reason: 'Existing transaction retained; duplicate source row excluded' }],
      ...variant === 'button_3247' ? [] : [{ row: '8', reason: 'Invalid source date; row excluded' }],
    ], ...duplicates.map(row => ({ row: row.reference, reason: 'Existing transaction retained; source row excluded' }))] }
}
export const selectedLedgerImport = (session: FinanceSession): LedgerImport | undefined =>
  session.records.ledger.imports[session.records.ledger.selectedImportId ?? ''] ?? session.records.ledger.importReview

export const canUndoLedgerImportMovement = (session: FinanceSession, batch: LedgerImport, id: string): boolean => {
  const movement = financeMovement(session, id)
  return Boolean(movement && !movement.locked && !movement.evidenceId && movement.revision === 1
    && !receiptsForMovement(session, id).length && batch.rows.some(row => row.id === id)
    && !cashMutationBlocked(session, { ...movement, deleted: true })
    && !Object.values(session.records.ledger.statements).some(statement => statement.status === 'complete'
      && statement.snapshot.some(item => item.id === id)))
}

export const reduceLedgerImports = (command: FinanceCommand, result: FinanceTransition): FinanceTransition => {
  let { session, destination } = result
  const { screen, nodeId } = command, ledger = session.records.ledger
  const get = (id: string, fallback = '') => financeField(session, screen, id, fallback)
  if (screen === 'transaction_history' && nodeId === 'button_672') {
    const movement = financeMovement(session, ledger.selectedMovementId)
    if (movement?.importId) session = updateLedger(session, { selectedImportId: movement.importId })
  }
  if (screen === 'import_upload' && nodeId === 'button_1207') {
    const file = get('upload_1206'), account = ledgerAccountFromOption(session,
      get('select_1204', ledgerImportFields(screen, session).select_1204))
    if (!file.trim()) return ledgerFailure(session, screen, 'required')
    if (!/\.(csv|tsv|xlsx?|ods)$/i.test(file)) return ledgerFailure(session, screen, 'mapping')
    if (!account || account.archived) return ledgerFailure(session, screen, 'account')
    const format = get('select_1205', 'Detect from file')
    if (!['Detect from file', 'CSV / TSV / Excel'].includes(format)) return ledgerFailure(session, screen, 'mapping')
    destination = /\.(xlsx?|ods)$/i.test(file) ? 'import_sheet' : account.id === 'eur' ? 'import_eur' : 'import_mapping'
  }
  if (screen === 'import_sheet' && nodeId === 'button_2252') {
    if (get('select_2250', '1') !== '1' || get('select_2249', 'November GBP') === 'October GBP') {
      return ledgerFailure(session, screen, 'mapping')
    }
    if (get('select_2249', 'November GBP') === 'EUR account') {
      session = { ...session, fields: { ...session.fields, 'import_upload:select_1204': ledgerAccountOption(session, 'eur') } }
      destination = 'import_eur'
    }
  }
  if (screen === 'import_mapping' && nodeId === 'button_1219') {
    const mapping = ledgerMappingFields(session)
    if (mapping.select_1209 !== 'Booking date' || mapping.select_1215 !== 'Description'
      || mapping.select_1216 !== 'Reference' || mapping.select_1213 !== 'Full stop: 120.50'
      || mapping.select_1210 === 'YYYY-MM-DD') return ledgerFailure(session, screen, 'mapping')
    if (mapping.select_1212 === 'Debit / Credit') destination = 'import_debit_credit'
  }
  if (screen === 'import_errors' && nodeId === 'button_1255') {
    if (!ledgerDate(get('input_1254', '2026-11-03'))) return ledgerFailure(session, screen, 'date')
  }
  if (screen === 'import_duplicates' && nodeId === 'button_1267') destination = get('select_1266', 'Keep excluded')
    === 'Treat as a separate transaction after review' ? 'import_duplicate_included' : 'import_preview'
  if (screen === 'import_duplicates' && nodeId === 'button_1268') session = clearLedgerFields(session, screen)
  if (screen === 'import_template' && nodeId === 'button_1224') {
    const name = get('input_1222', 'Main bank CSV').trim()
    if (!name) return ledgerFailure(session, screen, 'required')
    session = updateLedger(session, { mappings: { ...ledger.mappings,
      [name]: { name, fields: ledgerMappingFields(session) } },
      error: undefined })
  }
  if (screen === 'import_template' && destination && destination !== screen) session = clearLedgerFields(session, screen)
  if (screen === 'import_saved_mapping' && destination === 'import_mapping') {
    const name = String(session.state.finance_mapping ?? Object.keys(ledger.mappings)[0] ?? '')
    const mapping = ledger.mappings[name]
    if (mapping) session = { ...session, fields: { ...session.fields, ...Object.fromEntries(
      Object.entries(mapping.fields).map(([id, value]) => [`import_mapping:${id}`, value])) } }
  }
  if (nodeId === 'button_2254') session = { ...session, fields: { ...session.fields,
    'import_upload:select_1204': ledgerAccountOption(session, 'eur') } }
  const reviewVariant: Record<string, string> = { import_confirm: 'button_1273', import_confirm_corrected: 'button_3247',
    import_duplicate_included: 'button_3254', import_excluded_confirm: 'button_3484', import_eur: 'button_2258' }
  if (destination && reviewVariant[destination] && !selectedLedgerImport(session)?.movementIds.length) {
    session = updateLedger(session, { importReview: reviewedLedgerImport(session, reviewVariant[destination]!),
      error: undefined })
  }
  if (nodeId && importResults[nodeId]) {
    const existing = selectedLedgerImport(session)
    if (existing?.status === 'committed' || existing?.status === 'undone') return { session, destination: existing.resultRoute }
    const batch = ledger.importReview ?? reviewedLedgerImport(session, nodeId)
    if (!batch.rows.length) return ledgerFailure(session, screen, 'review')
    const account = financeAccount(session, batch.accountId)
    if (!account || account.archived) return ledgerFailure(session, screen, 'account')
    if (batch.rows.some(row => !ledgerDate(row.date) || ledgerMinor(row.amount, row.currency) === undefined)) {
      return ledgerFailure(session, screen, 'date')
    }
    for (const row of batch.rows) session = commitLedgerMovement(session, row)
    const committed = { ...batch, status: 'committed' as const, movementIds: batch.rows.map(row => row.id), resultRoute: importResults[nodeId]! }
    session = updateLedger(session, { imports: { ...session.records.ledger.imports, [batch.id]: committed },
      selectedImportId: batch.id, importReview: undefined, error: undefined })
    destination = committed.resultRoute
  }
  if (nodeId === 'button_1284') {
    const batch = selectedLedgerImport(session)
    if (!batch || batch.status === 'review') return ledgerFailure(session, screen, 'review')
    destination = batch.resultRoute
  }
  if (nodeId === 'button_1294') {
    const batch = selectedLedgerImport(session)
    if (!batch || batch.status === 'review') return ledgerFailure(session, screen, 'review')
    if (batch.status !== 'undone') {
      const removedIds: string[] = []
      for (const id of batch.movementIds) {
        const movement = financeMovement(session, id)
        if (movement && canUndoLedgerImportMovement(session, batch, id)) {
          session = commitLedgerMovement(session, { ...movement, deleted: true })
          if (!financeMovement(session, id)) removedIds.push(id)
        }
      }
      session = updateLedger(session, { imports: { ...session.records.ledger.imports,
        [batch.id]: { ...batch, status: 'undone', removedIds, resultRoute: 'import_undo_result' } } })
    }
  }
  if (screen === 'import_undo' && destination === 'imported_cleaner_locked') {
    const batch = selectedLedgerImport(session), retained = batch?.movementIds.find(id => financeMovement(session, id))
    if (retained) session = updateLedger(session, { selectedMovementId: retained })
  }
  if (['button_1277', 'button_3249', 'button_3486', 'button_3257'].includes(nodeId ?? '')) {
    session = { ...session, state: { ...session.state, finance_search_transactions: '' } }
  }
  return { session, destination }
}
