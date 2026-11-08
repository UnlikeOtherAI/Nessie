import { financeMovement, clearLedgerFields, updateLedger, selectLedgerMovement } from './ledger-model'
import type { FinanceCommand, FinanceSession, FinanceTransition } from './finance-records'
import { completedPeriod } from './ledger-mutation'

/** Authored aliases name a record, never the last generic detail somebody opened. */
export const ledgerMovementRoutes: Record<string, string> = {
  filtered_transaction: 'office', tag_studio_transaction: 'office', tag_november_transaction: 'office',
  calendar_transaction: 'office', rent_transaction: 'rent', calendar_rent_transaction: 'rent',
  harbour_transaction: 'harbour', tag_november_harbour_transaction: 'harbour',
  transaction_split: 'harbour',
  eur_cloud_transaction: 'eur-cloud', main_refund: 'paper-refund', calendar_main_refund: 'paper-refund',
  refund: 'office-refund', calendar_refund: 'office-refund',
  invoice_payment: 'oak014', calendar_invoice_payment: 'oak014',
  power_payment: 'power-original', calendar_power_payment: 'power-original', tag_studio_power_payment: 'power-original',
  travel_train: 'travel-train', travel_bus: 'travel-bus', travel_taxi: 'travel-taxi',
}
export const ledgerAccountRoutes: Record<string, string> = {
  account: 'main', account_card: 'card', account_eur: 'eur', account_reserve: 'reserve',
  old_cash_account: 'old-cash', account_old_eur: 'old-eur',
}
export const ledgerMovementId = (session: FinanceSession, screen: string): string => {
  if (['invoice_payment', 'supplier_payment'].includes(screen)) {
    const allocation = session.records.business.allocations[session.records.business.selectedAllocation ?? '']
    if (allocation) return allocation.movementId
  }
  return ledgerMovementRoutes[screen] ?? session.records.ledger.selectedMovementId
}
export const ledgerMovementForScreen = (session: FinanceSession, screen: string) =>
  screen === 'office_split' && session.records.ledger.splitDraft ? session.records.ledger.splitDraft
    : screen === 'income_saved' && !['income'].includes(financeMovement(session, session.records.ledger.selectedMovementId)?.kind ?? '')
      ? financeMovement(session, 'harbour-income') : financeMovement(session, ledgerMovementId(session, screen))
export const ledgerDetailRoute = (id: string): string => ({ office: 'transaction', harbour: 'harbour_transaction',
  rent: 'rent_transaction', 'eur-cloud': 'eur_cloud_transaction', oak014: 'invoice_payment',
  'office-refund': 'refund', 'paper-refund': 'main_refund', 'power-original': 'power_payment',
}[id] ?? 'transaction')
const newEditors = ['transaction_new', 'income_new', 'child_transaction_new', 'account_new', 'child_account_new',
  'balance_adjust', 'card_payment', 'import_upload']
const transactionEditDetours = new Set(['transaction_evidence', 'transaction_evidence_pick',
  'transaction_evidence_attach', 'transaction_evidence_unlinked', 'evidence_view', 'evidence_view_edit',
  'evidence_view_edit_2'])
const recordEditors = ['transaction_edit', 'transaction_location', 'office_split', 'transaction_split',
  'account_edit', 'account_card_edit']
const movementFlow = ['transaction', 'transaction_edit', 'transaction_delete', 'transaction_deleted',
  'transaction_location', 'transaction_history', 'office_split', 'locked_transaction', 'reconcile_reopen']

export const transitionLedgerIdentity = (command: FinanceCommand, result: FinanceTransition): FinanceTransition => {
  let { session, destination } = result
  if (!destination) return result
  let ledger = session.records.ledger
  const explicit = command.actions.find(action => action.type === 'set_state' && action.stateKey === 'finance_movement')
  let movementId = typeof explicit?.value === 'string' && explicit.value ? explicit.value : undefined
  movementId ??= ledgerMovementRoutes[destination]
  if (!movementId && movementFlow.includes(destination)) movementId = ledgerMovementRoutes[command.screen]
  if (!movementId && destination === 'transaction' && !movementFlow.includes(command.screen)
    && !['transaction_new', 'income_new', 'child_transaction_new'].includes(command.screen)) movementId = 'office'
  if (movementId) session = updateLedger(selectLedgerMovement(session, movementId,
    !explicit && movementFlow.includes(command.screen) ? ledger.taskOrigin : undefined), {
    ...explicit || !movementFlow.includes(command.screen) ? { movementOrigin: command.screen } : {} })
  const explicitAccount = command.actions.find(action => action.stateKey === 'finance_account')
  const accountId = typeof explicitAccount?.value === 'string' ? explicitAccount.value
    : destination === 'account' && ['account_edit', 'account_history', 'balance_adjust', 'account_archive',
      'account_archive_confirm', 'account_archived_done', 'main_account_restore'].includes(command.screen)
      ? undefined : ledgerAccountRoutes[destination]
  if (accountId) session = updateLedger(session, { selectedAccountId: accountId })
  if (destination === 'reconcile_reopen') {
    const movement = financeMovement(session, session.records.ledger.selectedMovementId)
    const statement = ledger.statements[ledger.correctionRequest?.statementId ?? '']
      ?? (command.screen.startsWith('statement') ? ledger.statements[ledger.selectedStatementId]
        : movement && completedPeriod(session, movement))
    if (statement) session = updateLedger(session, { selectedStatementId: statement.id,
      selectedAccountId: statement.accountId })
  }
  if (destination === 'statement_october') session = updateLedger(session, {
    selectedStatementId: 'statement-october', selectedAccountId: 'main',
  })
  const statementSelection = command.actions.find(action => action.stateKey === 'finance_statement')
  if (typeof statementSelection?.value === 'string') {
    const statement = ledger.statements[statementSelection.value]
    session = updateLedger(clearLedgerFields(session, 'reconcile_match'), {
      selectedStatementId: statementSelection.value, ...statement ? { selectedAccountId: statement.accountId } : {},
    })
  }
  if (['reconcile_match', 'statement', 'statements'].includes(destination)
    && ['overview', 'report_income', 'report_categories'].includes(command.screen)) {
    session = updateLedger(session, { selectedAccountId: 'main', selectedStatementId: 'statement-november' })
  }
  if (destination === 'child_account' && ledger.childAccountId) {
    const childAccountId = typeof explicitAccount?.value === 'string' ? explicitAccount.value : ledger.childAccountId
    session = updateLedger(session, { selectedAccountId: childAccountId, childAccountId })
  }
  if (destination === 'transfer' && command.screen !== 'transfer_confirm' && command.screen !== 'card_payment_review') {
    const transferId = financeMovement(session, session.records.ledger.selectedMovementId)?.transferId
    if (transferId) session = updateLedger(session, { selectedTransferId: transferId })
  }
  if (destination === 'income_saved' && command.screen !== 'income_new') {
    session = updateLedger(session, { selectedMovementId: 'harbour-income' })
  }
  if (newEditors.includes(destination) && command.screen !== destination
    && !['transfer_confirm', 'card_payment_review', 'import_mapping', 'import_sheet', 'reconcile_reopen'].includes(command.screen)
    && !(destination === 'transaction_new' && ['new_transaction_evidence', 'new_transaction_evidence_unlinked',
      'new_transaction_evidence_pick', 'new_transaction_evidence_attach', 'evidence_view_new', 'evidence_view_new_2',
      'office_split', 'templates', 'template_edit', 'template_income', 'template_transfer'].includes(command.screen))) {
    session = clearLedgerFields(session, destination)
    ledger = session.records.ledger
    const draftIds = { ...ledger.draftIds, [destination]: `ledger-${destination}-${ledger.nextId}` }
    const submissions = { ...ledger.submissions }
    delete submissions[destination]
    session = updateLedger(session, { draftIds, submissions, nextId: ledger.nextId + 1, error: undefined,
      ...destination === 'transaction_new' ? { splitDraft: undefined } : {} })
    if (destination === 'import_upload') session = updateLedger(session, { importReview: undefined, selectedImportId: undefined })
  }
  if (recordEditors.includes(destination) && command.screen !== destination
    && !['transaction_delete', 'transaction_location', 'office_split', 'transaction_split', 'account_archive',
      'balance_adjust', 'reconcile_reopen'].includes(command.screen)
    && !(destination === 'transaction_edit' && transactionEditDetours.has(command.screen))) {
    session = clearLedgerFields(session, destination)
  }
  if (destination === 'transfer_new' && !['transfer_confirm', 'transfer_new'].includes(command.screen)) {
    session = clearLedgerFields(session, 'transfer_new')
    const editing = command.screen === 'transfer'
    ledger = session.records.ledger
    session = updateLedger(session, { transferReview: editing ? ledger.transfers[ledger.selectedTransferId] : undefined,
      draftIds: { ...ledger.draftIds, transfer_new: editing ? ledger.selectedTransferId : `transfer-${ledger.nextId}` },
      submissions: Object.fromEntries(Object.entries(ledger.submissions).filter(([key]) => key !== 'transfer_new')),
      nextId: ledger.nextId + 1 })
  }
  if (destination === 'office_split' && command.screen !== 'transaction_new') {
    session = updateLedger(session, { splitDraft: undefined })
  }
  return { session, destination }
}
