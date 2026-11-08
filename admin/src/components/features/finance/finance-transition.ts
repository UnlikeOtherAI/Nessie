import { applyMockFormAction } from './mock-form-state'
import { businessDestination, reduceBusinessRecord } from './business-record'
import { ledgerDerivedStateKeys, ledgerDestination, reduceLedgerRecord, transitionLedgerIdentity } from './ledger-record'
import { receiptDestination, reduceReceiptRecord } from './receipt-record'
import { reduceReportRecord } from './report-record'
import { financeField, type FinanceCommand, type FinanceSession, type FinanceTransition } from './finance-records'
import { reduceScheduleRecord, scheduleDestination } from './schedule-record'
import { reduceTemplateRecord } from './template-record'
import { reduceCategoryRecord } from './category-record'
import { reduceRateRecord } from './rate-record'
import { reducePreferencesRecord } from './preferences-record'
import { reduceReceiptFiles } from './receipt-files'
import { reduceIntakeRule } from './intake-rules'
import { reduceHomeRecord } from './home-record'
import { retailDerivedStateKeys, retailDestination } from './retail-record'

/** One local transition commits authored state, record changes and its destination together. */
export const applyFinanceCommand = (current: FinanceSession, command: FinanceCommand): FinanceTransition => {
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
  const messageFields: Record<string, string> = { agent_request: 'textarea_1615', agent_personal: 'textarea_2507' }
  if (destination === 'agent_received' && messageFields[command.screen]) {
    const message = financeField(current, command.screen, messageFields[command.screen]!)
    if (message.trim()) state.finance_task = message
  }
  if (command.screen === 'accounts' && destination === 'account') state.report_category_scope = false
  let result: FinanceTransition = transitionLedgerIdentity(command, { destination,
    session: { ...current, ...applyMockFormAction(current, command.nodeId), state } })
  for (const reduce of [reduceReceiptRecord, reduceLedgerRecord]) {
    result = reduce(command, result)
  }
  result = reduceBusinessRecord(command, result, current)
  for (const reduce of [reduceScheduleRecord, reduceTemplateRecord, reduceCategoryRecord,
    reduceRateRecord, reducePreferencesRecord, reduceReceiptFiles, reduceIntakeRule]) result = reduce(command, result)
  result = reduceHomeRecord(command, result, current)
  result = reduceReportRecord(command, result, current)
  if (result.destination) result.destination = resolveFinanceDestination(result.destination, result.session)
  return result
}

export const resolveFinanceDestination = (route: string, session: FinanceSession): string => {
  const id = route.replace(/^m_/, '')
  return retailDestination(scheduleDestination(receiptDestination(ledgerDestination(businessDestination(id, session),
    session), session), session), session)
}
