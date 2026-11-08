import { applyMockFormAction } from './mock-form-state'
import { businessDestination, reduceBusinessRecord } from './business-record'
import { ledgerDerivedStateKeys, ledgerDestination, reduceLedgerRecord, transitionLedgerIdentity } from './ledger-record'
import { receiptDestination, reduceReceiptRecord } from './receipt-record'
import { reduceReportRecord } from './report-record'
import type { FinanceCommand, FinanceSession, FinanceTransition } from './finance-records'
import { agentDestination, gateAgentCommand, reduceAgentRecord } from './agent-record'
import { reduceScheduleRecord, scheduleDestination } from './schedule-record'
import { reduceTemplateRecord } from './template-record'
import { reduceCategoryRecord } from './category-record'
import { reduceRateRecord } from './rate-record'
import { reducePreferencesRecord } from './preferences-record'
import { reduceReceiptFiles } from './receipt-files'
import { reduceIntakeRule } from './intake-rules'
import { reduceCollectionFilters } from './collection-filters'
import { reduceCollectionBulk } from './collection-bulk'
import { reduceCollectionTags } from './collection-tags'
import { updateCollections } from './collection-model'
import { reduceHomeRecord } from './home-record'
import { retailDerivedStateKeys, retailDestination } from './retail-record'
import { reduceCashHandoff } from './cash-handoff'
import { finalizeLedgerMutation } from './ledger-mutation'

/** One local transition commits authored state, record changes and its destination together. */
export const applyFinanceCommand = (current: FinanceSession, command: FinanceCommand): FinanceTransition => {
  const blocked = gateAgentCommand(current, command)
  if (blocked) return blocked
  const state = { ...current.state }
  let destination: string | undefined
  for (const action of command.actions) {
    if (action.type === 'set_state' && action.stateKey && !ledgerDerivedStateKeys.has(action.stateKey)
      && !retailDerivedStateKeys.has(action.stateKey)) {
      state[action.stateKey] = action.value ?? null
    }
    if (action.type === 'toggle' && action.stateKey) state[action.stateKey] = !state[action.stateKey]
    if (action.type === 'navigation') destination = action.targetRoute?.replace(/^m_/, '')
  }
  if (command.screen === 'accounts' && destination === 'account') state.report_category_scope = false
  let result: FinanceTransition = transitionLedgerIdentity(command, { destination,
    session: { ...current, ...applyMockFormAction(current, command.nodeId), state } })
  if (command.nodeId === 'finance-clear-search' && ['transactions', 'transactions_page_2', 'transactions_filtered',
    'transactions_no_matches', 'receipts', 'receipts_page_2', 'receipt_filtered'].includes(command.screen)) {
    const home = command.screen.startsWith('transaction') ? 'transactions' : 'receipts'
    result.session = updateCollections(result.session, { [home]: { ...result.session.records.collections[home], query: '' } })
  }
  for (const reduce of [reduceReceiptRecord, reduceLedgerRecord]) {
    result = reduce(command, result)
  }
  result = reduceBusinessRecord(command, result, current)
  for (const reduce of [reduceScheduleRecord, reduceTemplateRecord, reduceCategoryRecord,
    reduceRateRecord, reducePreferencesRecord, reduceReceiptFiles, reduceIntakeRule,
    reduceCollectionFilters, reduceCollectionBulk, reduceCollectionTags]) result = reduce(command, result)
  result = reduceHomeRecord(command, result, current)
  result = reduceCashHandoff(command, result, current)
  result = finalizeLedgerMutation(current, result, command)
  result = reduceReportRecord(command, result, current)
  result = reduceAgentRecord(command, result, current)
  if (result.destination) result.destination = resolveFinanceDestination(result.destination, result.session)
  return result
}

export const resolveFinanceDestination = (route: string, session: FinanceSession): string => {
  let id = route.replace(/^m_/, '')
  if (id === 'eurotrain_conflict' && session.records.receipts.conflicts.eurotrain?.status === 'resolved') id = 'receipt_fx'
  if (['eurotrain_conflict', 'eurotrain_latest'].includes(id)
    && session.records.receipts.byId.eurotrain?.status === 'Deleted') return 'receipts'
  if (id === 'eurotrain_latest' && !session.records.collections.tagDecision) return 'eurotrain_conflict'
  if (id === 'transaction_bulk_confirm' && session.records.collections.bulk?.home !== 'transactions') return 'transaction_bulk'
  if (id === 'transaction_bulk_confirm' && session.records.collections.bulk?.status === 'applied') return 'transaction_bulk_done'
  if (id === 'transaction_bulk_done' && (session.records.collections.bulk?.home !== 'transactions'
    || session.records.collections.bulk.status !== 'applied')) return 'transaction_bulk'
  if (id === 'bulk_result' && (session.records.collections.bulk?.home !== 'receipts'
    || session.records.collections.bulk.status !== 'applied')) return 'receipt_bulk'
  const business = businessDestination(id, session)
  const ledger = ledgerDestination(business, session)
  const receipt = receiptDestination(ledger, session)
  return agentDestination(retailDestination(scheduleDestination(receipt, session), session), session)
}
