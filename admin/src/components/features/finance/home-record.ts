import type { FinanceCommand, FinanceSession, FinanceTransition } from './finance-records'
import { overviewDefaults, updateHome } from './home-model'
import { reduceHomeRecovery } from './home-recovery'
import { reduceRetailRecord } from './retail-record'
import { updateLedger } from './ledger-model'

export const reduceHomeRecord = (command: FinanceCommand, result: FinanceTransition,
  previous: FinanceSession): FinanceTransition => {
  let { session, destination } = result
  if (destination === 'overview_customise' && command.screen !== 'overview_customise') {
    session = updateHome(session, { overviewDraft: { ...session.records.home.overview } })
  }
  if (command.screen === 'overview_customise') {
    if (command.nodeId === 'button_1071') {
      session = updateHome(session, { overviewDraft: overviewDefaults() }); destination = command.screen
    } else if (destination && destination !== command.screen) {
      session = updateHome(session, { ...command.nodeId === 'button_1070'
        ? { overview: { ...session.records.home.overviewDraft ?? session.records.home.overview } } : {},
      overviewDraft: undefined })
    }
  }
  if (command.nodeId?.startsWith('home-statement:')) {
    const statement = session.records.ledger.statements[command.nodeId.slice('home-statement:'.length)]
    if (statement && statement.status !== 'complete') session = updateLedger(session, {
      selectedStatementId: statement.id, selectedAccountId: statement.accountId,
    })
  }
  return reduceRetailRecord(command, reduceHomeRecovery(command, { session, destination }, previous))
}
