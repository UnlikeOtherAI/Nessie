import { appendFinanceContent, financeMoney, financeParagraph, financeRecordRow,
  mapFinanceScreen, type FinanceSession } from './finance-records'
import { replaceFinanceRecords, financeRecordNodes } from './finance-collections'
import { financeAccount, ledgerAmount, ledgerMinor } from './ledger-model'
import { selectedStatement, statementCandidates, statementSelectedIds, statementDifference,
  ledgerMatchIds, reconciliationAccountId } from './ledger-reconciliation'
import { ledgerMovementRow } from './ledger-movement-presentation'
import type { MockNode, MockScreen } from './mock-types'
import { statementMatchingTable, statementRecordTableRow } from './ledger-statement-presentation'

export const projectLedgerReconciliation = (source: MockScreen, id: string, session: FinanceSession): MockScreen => {
  if (!id.startsWith('reconcile') && !id.startsWith('statement')) return source
  let screen = source
  const accountId = reconciliationAccountId(session, id)
  const statement = selectedStatement(session, accountId)
  const account = financeAccount(session, statement.accountId)!
  const candidates = statementCandidates(session, statement)
  const selected = statementSelectedIds(session, statement)
  const difference = statementDifference(session, statement)
  const money = (minor: number) => financeMoney(ledgerAmount(minor, account.currency), account.currency)
  const close = financeMoney(statement.closing, account.currency)
  const summary = `${account.name} · ${statement.date} · closing ${close} · ${selected.length} matched `
    + (selected.length === 1 ? 'entry' : 'entries')
  const heading = screen.content[0]?.children?.find(node => node.component === 'heading')?.id
  if (id === 'statements') {
    const stored = Object.values(session.records.ledger.statements).filter(item => item.accountId === accountId)
    const list = stored.length ? stored : [statement]
    const rows: MockNode[] = list.map(item => ({ ...financeRecordRow(`ledger-statement-${item.id}`, `Statement to ${item.date}`,
      `${account.name} · closing ${financeMoney(item.closing, account.currency)} · ${statementSelectedIds(session, item).length} matched entries`
        + ` · Difference ${money(statementDifference(session, item))}`, item.status === 'complete' ? 'Reconciled' : 'In progress',
      item.status === 'complete' ? 'statement' : 'reconcile_match'),
    interaction: [{ type: 'set_state' as const, stateKey: 'finance_statement', value: item.id },
      { type: 'navigation' as const, targetRoute: item.status === 'complete' ? 'statement' : 'reconcile_match' }],
    }))
    if (accountId === 'main' && !stored.some(item => item.id === 'statement-october')) rows.push(
      ...financeRecordNodes(source, session.state).filter(node =>
      node.interaction?.some(action => action.targetRoute === 'statement_october')))
    screen = replaceFinanceRecords(screen, rows, true)
  }
  if (['statement', 'statement_october'].includes(id)) screen = replaceFinanceRecords(screen,
    candidates.map(item => statementRecordTableRow(ledgerMovementRow(session, item))), true)
  if (id === 'reconcile_difference') screen = replaceFinanceRecords(screen, candidates.filter(item => !selected.includes(item.id))
    .map(item => ledgerMovementRow(session, item)), true)
  screen = mapFinanceScreen(screen, node => {
    if (id === 'reconcile_reopen' && node.id === heading) return { ...node,
      props: { ...node.props, text: `Reopen statement to ${statement.date}?` } }
    if (['input_830', 'input_1855', 'input_1846'].includes(node.id)) return { ...node,
      props: { ...node.props, label: `Closing balance · ${account.currency}` } }
    if (id === 'reconcile_match' && node.component !== 'table' && node.children?.some(child => child.component === 'checkbox')) {
      const controls: MockNode[] = candidates.map(item => ({
        id: Object.keys(ledgerMatchIds).find(key => ledgerMatchIds[key] === item.id) ?? `ledger-match-${item.id}`,
        component: 'checkbox', props: { label: `${item.payee} · ${financeMoney(item.amount, item.currency)} · ${item.date}`,
          checked: selected.includes(item.id), disabled: statement.status === 'complete' },
      }))
      const first = node.children.find(child => child.component === 'checkbox')
      return { ...node, children: node.children.flatMap(child => child === first
        ? [statementMatchingTable(candidates, controls, account.currency)]
        : child.component === 'checkbox' ? [] : [child]) }
    }
    if (['stat_2642', 'stat_864'].includes(node.id)) return { ...node, props: { ...node.props, value: close } }
    if (['stat_2643', 'stat_865'].includes(node.id)) return { ...node, props: { ...node.props,
      value: money(ledgerMinor(statement.closing, account.currency)! - difference) } }
    if (['stat_2644', 'stat_866'].includes(node.id)) return { ...node, props: { ...node.props, value: money(difference) } }
    if (['paragraph_1857', 'paragraph_1848'].includes(node.id)) return { ...node, props: { ...node.props,
      text: `${summary} · Difference ${money(difference)}` } }
    if (id === 'reconcile_difference' && node.id === heading) return { ...node, props: { ...node.props,
      text: `Resolve ${money(difference)} difference` } }
    if (node.id === 'alert_1833') return { ...node, props: { ...node.props,
      text: `${candidates.length - selected.length} unmatched entries · Difference ${money(difference)}. No adjustment created.` } }
    if (node.id === 'button_1840' && (!candidates.some(item => item.id === 'paper-refund') || selected.includes('paper-refund'))) return null
    if (node.id === 'paragraph_860') return { ...node, props: { ...node.props,
      text: `${summary} · Difference ${money(difference)}` } }
    if (id === 'statements' && node.id === heading) return { ...node,
      props: { ...node.props, text: `${account.name} · statements` } }
    if (id === 'statement' && node.id === heading) return { ...node, props: { ...node.props, text: `Statement to ${statement.date}` } }
    if (['statement_card', 'statement_eur'].includes(id) && node.id === heading) return { ...node,
      props: { ...node.props, text: `${account.name} · Statement to ${statement.date}` } }
    if (['paragraph_2601', 'paragraph_1860', 'paragraph_1851'].includes(node.id)) return { ...node, props: { ...node.props, text: summary } }
    if (['badge_2600', 'badge_1859', 'badge_1850'].includes(node.id)) return { ...node, props: { ...node.props,
      text: statement.status === 'complete' ? 'Reconciled' : 'Not reconciled' } }
    if (node.id === 'button_2639' && statement.status === 'complete') return null
    if (node.id === 'button_2640' && !statement.snapshot.some(item => item.id === 'office')) return null
    return node
  })
  if (['statement', 'statement_card', 'statement_eur'].includes(id) && statement.history.length) screen = appendFinanceContent(screen,
    statement.history.map((event, index) => financeParagraph(`ledger-reopen-history-${index}`,
      `${event.date} · ${event.actor} · Reopened: ${event.reason} · previous closing ${event.closing} ${account.currency}`)))
  return screen
}
