import { appendFinanceContent, financeField, financeMoney, financeParagraph, financeRecordRow,
  mapFinanceScreen, prependFinanceRows, type FinanceCommand, type FinanceMovement,
  type FinanceSession, type FinanceTransition } from './finance-records'
import type { MockNode, MockScreen } from './mock-types'

const importRows = [
  ['cleaners', 'Studio Cleaners', '2026-11-03', '-64.00'],
  ['windows', 'Window Care', '2026-11-03', '-36.00'],
  ['repairs', 'Desk Repairs', '2026-11-02', '-85.00'],
  ['printer', 'Printer Supplies', '2026-11-02', '-42.00'],
  ['insurance', 'Studio Insurance', '2026-11-01', '-90.00'],
  ['unknown', 'Unknown payee', '2026-11-03', '-18.00'],
] as const
const matching = ['checkbox_2646', 'checkbox_2647', 'checkbox_2648', 'checkbox_2649', 'checkbox_2650', 'checkbox_2651']
const matchAmounts = [-800, 450, 24.6, -120, 12, -100]
const selectedMatch = (session: FinanceSession, id: string): boolean =>
  financeField(session, 'reconcile_match', id, id === 'checkbox_2648' ? 'false' : 'true') === 'true'
const matchDifference = (session: FinanceSession): number => matching.reduce((sum, id, index) =>
  sum + (selectedMatch(session, id) ? 0 : matchAmounts[index]!), 0)

export const reduceLedgerRecord = (command: FinanceCommand, transition: FinanceTransition): FinanceTransition => {
  let { session, destination } = transition
  const { screen, nodeId } = command
  const flags: Record<string, Record<string, string | boolean>> = {
    button_650: { ledger_office_deleted: true, evidence_linked: false },
    button_869: { november_reconciled: true },
    button_903: { november_reconciled: false }, button_3237: { november_reconciled: false },
    button_4067: { rent_paused: true }, button_1180: { rent_paused: false },
    button_1172: { software_fixed: true }, button_826: { balance_adjusted: true },
    button_662: { office_split_saved: true },
  }
  if (nodeId && flags[nodeId]) session = { ...session, state: { ...session.state, ...flags[nodeId] } }
  if (nodeId === 'button_1273' || nodeId === 'button_3247') {
    const movements = { ...session.records.movements }
    for (const [id, payee, date, amount] of importRows.slice(0, nodeId === 'button_3247' ? 6 : 5)) {
      movements[`import-${id}`] = { id: `import-${id}`, payee, date, amount, currency: 'GBP',
        account: 'Main account', category: 'Other expenses', reference: `NOV-${id}` }
    }
    session = { ...session, records: { ...session.records, movements } }
  }
  if (nodeId === 'button_1840' || nodeId === 'button_2652') {
    session = { ...session, fields: { ...session.fields, 'reconcile_match:checkbox_2648': 'true' } }
    if (Math.abs(matchDifference(session)) > 0.005) destination = 'reconcile_match'
  }
  if (nodeId === 'button_869' && Math.abs(matchDifference(session)) > 0.005) {
    session = { ...session, state: { ...session.state, november_reconciled: false } }
    destination = 'reconcile_match'
  }
  if (screen === 'transfer_new' && nodeId === 'button_687') session = { ...session, state: { ...session.state,
    transfer_card: financeField(session, screen, 'select_678', 'Euro account · EUR') === 'Company card · GBP' } }
  return { session, destination }
}

export const ledgerDestination = (route: string, session: FinanceSession): string => {
  if (route === 'schedule' && session.state.rent_paused) return 'schedule_paused'
  if (route === 'schedule_failed' && session.state.software_fixed) return 'software_schedule_fixed'
  if (route === 'transaction_edit' && session.state.november_reconciled && !session.state.finance_movement) {
    return 'locked_transaction'
  }
  if (['transaction', 'transaction_edit'].includes(route) && session.state.ledger_office_deleted
    && !session.state.finance_movement) return 'transactions'
  return route
}

const movementRows = (session: FinanceSession): MockNode[] => Object.values(session.records.movements)
  .sort((left, right) => right.date.localeCompare(left.date))
  .map(item => financeRecordRow(`movement-${item.id}`, `${item.payee} · ${item.reference}`,
    `${item.date} · ${item.account} · ${item.category}`, financeMoney(item.amount, item.currency), 'transaction', item.id))

export const projectLedgerRecord = (screen: MockScreen, id: string, session: FinanceSession): MockScreen => {
  const isMainList = ['transactions', 'account'].includes(id)
  const card = id === 'transfer_new'
    ? financeField(session, id, 'select_678', 'Euro account · EUR') === 'Company card · GBP'
    : session.state.transfer_card
  const transferAmount = financeField(session, 'transfer_new', 'input_680', '100.00')
  const movement = session.records.movements[String(session.state.finance_movement)]
  let result = mapFinanceScreen(screen, node => {
    const route = node.interaction?.find(action => action.type === 'navigation')?.targetRoute?.replace(/^m_/, '')
    if (isMainList && node.component === 'section' && route === 'transaction') {
      if (session.state.ledger_office_deleted) return null
      return { ...node, interaction: [{ type: 'set_state', stateKey: 'finance_movement', value: '' },
        ...node.interaction ?? []] }
    }
    if (node.id === 'badge_603' && session.state.november_reconciled) return { ...node,
      props: { ...node.props, text: 'Expense · reconciled' } }
    if (session.state.november_reconciled && ['text_2933', 'text_2935'].includes(node.id)) return { ...node,
      props: { ...node.props, text: node.id === 'text_2933' ? 'Closing £12,345.67 · 6 matched entries' : 'Reconciled' } }
    if (session.state.november_reconciled && id === 'statements'
      && node.component === 'section' && route === 'reconcile_match') return {
      ...node, interaction: [{ type: 'navigation', targetRoute: 'statement' }],
    }
    if (node.id === 'table_2599' && session.state.balance_adjusted) return { ...node, props: { ...node.props,
      rows: [{ c0: '4 Nov 2026 · opening cash discrepancy adjustment −£5.00',
        c1: financeMoney(financeField(session, 'balance_adjust', 'input_823', '12340.67')) },
      ...node.props?.rows as Record<string, string>[]] } }
    if (node.id === 'input_681' && card) return { ...node, props: { ...node.props,
      label: 'Amount received · GBP', value: transferAmount } }
    if (card && ['table_688', 'table_694'].includes(node.id)) return { ...node, props: { ...node.props,
      rows: [{ c0: 'Main account', c1: `−${financeMoney(transferAmount)} GBP` },
        { c0: 'Company card', c1: `+${financeMoney(transferAmount)} GBP` },
        { c0: 'Transfer fee', c1: `−${financeMoney(financeField(session, 'transfer_new', 'input_683', '2.50'))} GBP` }] } }
    if (card && node.id === 'paragraph_695') return { ...node, props: { ...node.props,
      text: 'GBP transfer from Main account to Company card. Principal is excluded from income and expense.' } }
    if (card && node.id === 'button_698') return { ...node, props: { ...node.props, label: 'View Company card' },
      interaction: [{ type: 'navigation', targetRoute: 'account_card' }] }
    if (id === 'reconcile_match' && ['stat_2643', 'stat_2644'].includes(node.id)) {
      const difference = matchDifference(session)
      return { ...node, props: { ...node.props,
        value: financeMoney(node.id === 'stat_2643' ? 12345.67 - difference : difference) } }
    }
    if (id === 'transaction' && movement) {
      if (node.id === 'heading_6209') return { ...node, props: { ...node.props, text: movement.payee } }
      if (node.id === 'table_604') return { ...node, props: { ...node.props, rows: [
        { c0: 'Account', c1: `${movement.account} · ${movement.currency}` },
        { c0: 'Date', c1: movement.date }, { c0: 'Amount', c1: financeMoney(movement.amount, movement.currency) },
        { c0: 'Category', c1: movement.category }, { c0: 'Reference', c1: movement.reference },
      ] } }
      if (node.id === 'badge_603') return {
        ...node, props: { ...node.props, text: 'Recorded transaction' },
      }
      if (node.component === 'section' && route?.startsWith('receipt_')) return null
      if (['button_612', 'button_613', 'button_614', 'button_615', 'paragraph_3709'].includes(node.id)) return null
    }
    return node
  })
  if (isMainList && Object.keys(session.records.movements).length) {
    result = prependFinanceRows(result, movementRows(session))
  }
  if (id === 'transaction' && !movement && session.state.office_split_saved) {
    result = appendFinanceContent(result, [financeParagraph('saved-office-split',
      `Saved category allocation: ${financeMoney(financeField(session, 'office_split', 'input_654', '100.00'))}`
      + ` · ${financeField(session, 'office_split', 'select_655', 'Office supplies')}; `
      + `${financeMoney(financeField(session, 'office_split', 'input_657', '20.00'))}`
      + ` · ${financeField(session, 'office_split', 'select_658', 'Office supplies')}.`)])
  }
  return result
}

export const additionalLedgerMovement = (session: FinanceSession, movement: FinanceMovement): FinanceSession => ({
  ...session, records: { ...session.records, movements: { ...session.records.movements, [movement.id]: movement } },
})
