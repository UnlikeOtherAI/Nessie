import { appendFinanceContent, mapFinanceScreen, type FinanceSession } from './finance-records'
import { financeAccount, financeMovement, ledgerAmount } from './ledger-model'
import { statementOpeningMinor, statementContinuityBlocked } from './ledger-statement-chain'
import { selectedStatement } from './ledger-reconciliation'
import type { MockNode, MockScreen } from './mock-types'

const control = (id: string, key: string, targetRoute: string): MockNode => ({ id, component: 'button',
  props: { labelKey: `ledgerIntegrity.${key}`, variant: 'secondary' },
  interaction: [{ type: 'navigation', targetRoute }] })
const prose = (id: string, key: string, textValues?: Record<string, string>): MockNode => ({ id,
  component: 'paragraph', props: { textKey: `ledgerIntegrity.${key}`, textValues } })

/** Integrity messages wrap existing screens; card-payment presentation remains with its owning projector. */
export const projectLedgerIntegrity = (source: MockScreen, id: string, session: FinanceSession): MockScreen => {
  let screen = source
  const ledger = session.records.ledger
  const movement = financeMovement(session, ledger.selectedMovementId)
  const transfer = movement?.transferId && ledger.transfers[movement.transferId]
  if (id === 'transfer' && transfer && !transfer.retired) screen = appendFinanceContent(screen,
    [control('ledger-remove-transfer', 'removeTransfer', 'transaction_delete')])
  if (id === 'transaction_delete' && transfer) screen = mapFinanceScreen(screen, node => {
    if (node.id === 'paragraph_649') return prose(node.id, 'removeTransferHelp')
    if (node.id === 'button_650') return control('finance-retire-transfer', 'confirmRemoveTransfer', 'transactions')
    if (node.id === 'button_651') return { ...node, interaction: [{ type: 'navigation', targetRoute: 'transfer' }] }
    return node
  })
  if (ledger.error?.screen === id && ledger.error.key === 'closedPeriod' && ledger.correctionRequest) {
    screen = appendFinanceContent(screen, [control('ledger-review-period', 'reviewPeriod', 'reconcile_reopen')])
  }
  if (ledger.error?.screen === id && ledger.error.key === 'pairedTransfer') screen = appendFinanceContent(screen,
    [control('ledger-open-transfer', 'openTransfer', 'transfer')])
  if (id === 'locked_transaction' && transfer) screen = mapFinanceScreen(screen, node =>
    node.id === 'button_898' ? null : node)
  if (id === 'reconcile_reopen') {
    const statement = selectedStatement(session)
    const later = Object.values(ledger.statements).filter(item => item.accountId === statement.accountId
      && item.date > statement.date && item.status === 'complete').length
    screen = mapFinanceScreen(screen, node => {
      if (node.id === 'paragraph_901') return prose(node.id, 'reopenHelp', { count: String(later) })
      if (ledger.correctionRequest && ['button_6746', 'button_904'].includes(node.id)) return {
        ...node, interaction: [{ type: 'navigation', targetRoute: ledger.correctionRequest.screen }] }
      if (node.id === 'button_3237' && (ledger.correctionRequest
        || !statement.snapshot.some(row => row.id === movement?.id))) return null
      return node
    })
  }
  if (['reconcile_match', 'reconcile_ready', 'statement', 'statement_october', 'statement_card', 'statement_eur'].includes(id)) {
    const statement = selectedStatement(session)
    const currency = financeAccount(session, statement.accountId)!.currency
    screen = appendFinanceContent(screen, [prose('ledger-opening-anchor', 'openingAnchor', {
      amount: ledgerAmount(statementOpeningMinor(session, statement), currency), currency,
    })])
    if (statement.status !== 'complete' && statementContinuityBlocked(session, statement)) {
      screen = appendFinanceContent(screen, [prose('ledger-chain-review', 'chainReview')])
    }
    if (statement.status === 'complete') screen = appendFinanceContent(screen,
      [control('ledger-reopen-statement', 'reviewPeriod', 'reconcile_reopen')])
  }
  return screen
}
