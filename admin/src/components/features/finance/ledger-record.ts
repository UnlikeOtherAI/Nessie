import type { FinanceCommand, FinanceMovement, FinanceSession, FinanceTransition } from './finance-records'
import type { MockScreen } from './mock-types'
import { reduceLedgerTransactions, ledgerTransactionFields, movementLocked } from './ledger-transactions'
import { reduceLedgerAccounts, ledgerAccountFields } from './ledger-accounts'
import { reduceLedgerTransfers, ledgerTransferFields } from './ledger-transfers'
import { reduceLedgerImports, selectedLedgerImport, ledgerImportFields } from './ledger-imports'
import { reduceLedgerReconciliation, ledgerReconciliationFields, selectedStatement } from './ledger-reconciliation'
import { ledgerMovementRoutes, ledgerMovementId } from './ledger-identity'
import { financeMovement, commitLedgerMovement } from './ledger-model'
import { projectLedgerMovements } from './ledger-movement-presentation'
import { projectLedgerAccounts } from './ledger-account-presentation'
import { projectLedgerImports } from './ledger-import-presentation'
import { projectLedgerReconciliation } from './ledger-reconciliation-presentation'
import { correctionFields, reduceCashCorrection } from './cash-correction'
import { projectLedgerIntegrity } from './ledger-integrity-presentation'

export { financeAccounts, financeAccount, financeMovements, financeMovement, accountBalanceMinor } from './ledger-model'
export { transitionLedgerIdentity } from './ledger-identity'
/** Authored presentation flags cannot commit account or cash records. */
export const ledgerDerivedStateKeys = new Set(['main_archived', 'old_cash_restored', 'child_created',
  'child_recorded', 'child_balance', 'rent_replaced'])

export const reduceLedgerRecord = (command: FinanceCommand, transition: FinanceTransition): FinanceTransition => {
  let result = transition
  for (const reduce of [reduceLedgerTransactions, reduceLedgerAccounts, reduceLedgerTransfers,
    reduceLedgerImports, reduceLedgerReconciliation, reduceCashCorrection]) result = reduce(command, result)
  const { session } = result
  const scheduleFlags: Record<string, Record<string, boolean>> = { button_4067: { rent_paused: true },
    button_1180: { rent_paused: false }, button_1172: { software_fixed: true } }
  result.session = { ...session, state: { ...session.state, ...scheduleFlags[command.nodeId ?? ''],
    main_archived: session.records.ledger.accounts.main!.archived,
    old_cash_restored: !session.records.ledger.accounts['old-cash']!.archived,
    child_created: Boolean(session.records.ledger.childAccountId),
  } }
  return result
}
export const ledgerFieldValues = (screen: string, session: FinanceSession): Record<string, string> => ({
  ...ledgerTransactionFields(screen, session), ...ledgerAccountFields(screen, session),
  ...ledgerTransferFields(screen, session), ...ledgerReconciliationFields(screen, session),
  ...ledgerImportFields(screen, session),
  ...screen === 'expense_correction' ? correctionFields(session) : {},
})
export const ledgerDestination = (route: string, session: FinanceSession): string => {
  if (route === 'schedule' && session.state.rent_paused) return 'schedule_paused'
  if (route === 'schedule_failed' && session.state.software_fixed) return 'software_schedule_fixed'
  const movementRoute = route === 'transaction' || route === 'transaction_edit' || ledgerMovementRoutes[route]
  if (movementRoute && !financeMovement(session, ledgerMovementId(session, route))) return 'transactions'
  if (movementRoute && financeMovement(session, ledgerMovementId(session, route))?.transferId) return 'transfer'
  if (route === 'transaction_edit' && movementLocked(session, ledgerMovementId(session, route))) return 'locked_transaction'
  if (route === 'reconcile_match'
    && selectedStatement(session, session.records.ledger.selectedAccountId).status === 'complete') return 'statement'
  const batch = selectedLedgerImport(session)
  const importResults = ['import_result', 'import_result_corrected', 'import_duplicate_done', 'import_excluded_done',
    'import_eur_done']
  if (importResults.includes(route)) return batch && batch.status !== 'review' ? 'import_result' : 'import_upload'
  if (['import_undo', 'import_undo_result'].includes(route) && (!batch || batch.status === 'review')) return 'import_upload'
  if (route === 'card_payment_recorded'
    && session.records.ledger.transfers[session.records.ledger.selectedTransferId]?.toId !== 'card') return 'card_payment'
  if (route.startsWith('import_') && batch && batch.status !== 'review'
    && !['import_upload', 'import_undo', 'import_undo_result', 'imported_cleaner_locked', 'import_uncertain'].includes(route)
    && !route.includes('result') && !route.endsWith('_done')) return batch.resultRoute
  if (route === 'account_archived_done'
    && !session.records.ledger.accounts[session.records.ledger.selectedAccountId]?.archived) return 'account'
  if (route === 'main_account_restored' && session.records.ledger.accounts.main?.archived) return 'account'
  return route
}
export const projectLedgerRecord = (screen: MockScreen, id: string, session: FinanceSession): MockScreen => {
  let result = projectLedgerMovements(screen, id, session)
  result = projectLedgerAccounts(result, id, session)
  result = projectLedgerImports(result, id, session)
  return projectLedgerIntegrity(projectLedgerReconciliation(result, id, session), id, session)
}
/** Create once by stable id. A replay cannot overwrite a correction or revive a retired cash entry. */
export const additionalLedgerMovement = (session: FinanceSession, movement: FinanceMovement): FinanceSession => {
  if (financeMovement(session, movement.id, true)) return session
  return commitLedgerMovement(session, movement)
}
