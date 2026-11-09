import { financeCategoryOptions, incomeCategoryField, newFinanceCategory,
  settingsAccountOptions, settingsAccountLabel } from './configuration-references'
import { appendFinanceContent, financeField, financeMoney, financeRecordRow, mapFinanceScreen,
  type FinanceMovement, type FinanceSession } from './finance-records'
import { replaceFinanceRecords, isFinanceRecord } from './finance-collections'
import { financeAccount, financeAccounts, financeMovements, ledgerAmount, ledgerMinor } from './ledger-model'
import { ledgerMovementRoutes, ledgerMovementForScreen, ledgerDetailRoute } from './ledger-identity'
import { selectedLedgerAccount, ledgerAccountRoute } from './ledger-accounts'
import { ledgerAccountFromOption, ledgerAccountOption, ledgerTransactionFields, movementLocked } from './ledger-transactions'
import { ledgerTransferFields } from './ledger-transfers'
import type { MockNode, MockScreen } from './mock-types'
import { movementMatchesFilter } from './collection-model'

export const ledgerMovementRow = (session: FinanceSession, movement: FinanceMovement,
  destination?: string): MockNode => {
  const transfer = movement.transferId && session.records.ledger.transfers[movement.transferId]
  const category = movement.splits?.map(split => split.category).join(' / ') ?? movement.category
  const reference = movement.reference && !movement.transferId ? ` · ${movement.reference}` : ''
  return financeRecordRow(`movement-${movement.id}`, `${movement.payee}${reference}`,
    `${movement.date} · ${settingsAccountLabel(session, movement.accountId ?? '')} · ${category}`,
    financeMoney(movement.amount, movement.currency), destination ?? (transfer ? 'transfer' : ledgerDetailRoute(movement.id)), movement.id)
}
const transactionLists = ['transactions', 'transactions_page_2', 'transactions_filtered', 'transactions_no_matches',
  'transactions_day', 'transactions_calendar_day', 'transactions_tag', 'transactions_tag_november', 'transactions_tag_travel',
  'child_transactions', 'account', 'account_card', 'account_eur', 'child_account']
export const ledgerListMovements = (id: string, session: FinanceSession): FinanceMovement[] => {
  let movements = financeMovements(session)
  if (['account', 'account_card', 'account_eur', 'child_transactions', 'child_account'].includes(id)) {
    const accountId = id === 'account_card' ? 'card' : id === 'account_eur' ? 'eur'
      : id.startsWith('child') ? session.records.ledger.childAccountId : selectedLedgerAccount(session).id
    movements = movements.filter(item => item.accountId === accountId)
    if (session.state.report_category_scope && id === 'account') movements = movements.filter(item =>
      item.category === 'Office supplies' || item.splits?.some(split => split.category === 'Office supplies'))
  }
  if (['transactions_day', 'transactions_calendar_day'].includes(id)) {
    const date = id === 'transactions_day' ? '2026-11-02'
      : `2026-11-${String(session.state.finance_day ?? '1').padStart(2, '0')}`
    movements = movements.filter(item => item.date === date
      && (id !== 'transactions_calendar_day' || item.accountId === 'main'))
  }
  if (id.startsWith('transactions_tag')) {
    const tag = id === 'transactions_tag' ? 'Studio' : id.endsWith('travel') ? 'Travel' : 'November'
    movements = movements.filter(item => item.tags?.split(',').map(value => value.trim()).includes(tag))
  }
  if (['transactions', 'transactions_page_2', 'transactions_filtered', 'transactions_no_matches'].includes(id)) {
    const matches = movements.filter(item => movementMatchesFilter(item, session))
    // A paired transfer has one row when both legs match; an account/currency scope keeps its matching leg.
    // Fees are distinct cash movements, not another principal leg to collapse.
    movements = matches.filter(item => !item.transferId || item.kind !== 'transfer' || Number(item.amount) < 0
      || !matches.some(other => other.transferId === item.transferId && other.kind === 'transfer'
        && Number(other.amount) < 0))
  }
  return movements.sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id))
}
const detailScreens = ['transaction', 'transaction_history', 'income_saved', 'imported_cleaner_locked',
  ...Object.keys(ledgerMovementRoutes).filter(id => !['transaction_split', 'office_split'].includes(id))]
const detailRows = (session: FinanceSession, movement: FinanceMovement) => [
  { c0: 'Account', c1: settingsAccountLabel(session, movement.accountId ?? '') }, { c0: 'Date', c1: movement.date },
  { c0: 'Amount', c1: financeMoney(movement.amount, movement.currency) },
  { c0: 'Category', c1: movement.splits ? 'Split categories' : movement.category },
  ...movement.reference ? [{ c0: 'Reference', c1: movement.reference }] : [],
  ...movement.note ? [{ c0: 'Note', c1: movement.note }] : [],
  ...movement.tags ? [{ c0: 'Tags', c1: movement.tags }] : [],
  ...movement.location ? [{ c0: 'Place', c1: movement.location }] : [],
  ...movement.splits?.map(split => ({ c0: split.category, c1: financeMoney(split.amount, movement.currency) })) ?? [],
]
const movementTable = (session: FinanceSession, movement: FinanceMovement): MockNode => ({ id: 'ledger-movement-details', component: 'table',
  presentation: { kind: 'facts', label: 'c0', value: 'c1', numericRows: [2] },
  props: { columns: [{ key: 'c0', label: 'Field' }, { key: 'c1', label: 'Value' }], rows: detailRows(session, movement) } })
export const projectLedgerMovements = (source: MockScreen, id: string, session: FinanceSession): MockScreen => {
  let screen = source
  if (transactionLists.includes(id)) {
    const rows = ledgerListMovements(id, session).map(item => ledgerMovementRow(session, item,
      id === 'transactions_tag_travel' ? Object.entries(ledgerMovementRoutes).find(([route, movementId]) =>
        route.startsWith('travel_') && movementId === item.id)?.[0] : undefined))
    screen = screen.content.some(hasRecord) ? replaceFinanceRecords(screen, rows, true)
      : appendFinanceContent(screen, rows)
  }
  const movement = ledgerMovementForScreen(session, id)
  const headingId = screen.content[0]?.children?.find(node => node.component === 'heading')?.id
  const detail = detailScreens.includes(id) && movement
  screen = mapFinanceScreen(screen, node => {
    const kind = financeField(session, id, 'select_617', 'Expense')
    if (id === 'transaction_new' && ['Transfer', 'Balance adjustment'].includes(kind)) {
      if (['input_618', 'select_624', 'input_625', 'input_627', 'button_636', 'button_3408'].includes(node.id)) return null
      if (kind === 'Transfer' && node.id === 'input_626') return null
      if (kind === 'Balance adjustment' && node.id === 'input_626') return { ...node,
        props: { ...node.props, label: 'Reason' } }
    }
    const route = node.interaction?.find(action => action.type === 'navigation')?.targetRoute?.replace(/^m_/, '')
    if (id === 'transactions_calendar_day' && node.id === 'paragraph_3706') return ledgerListMovements(id, session).length
      ? null : { ...node, visibility: undefined }
    if (id === 'transaction' && node.id === 'button_6210' && session.records.ledger.movementOrigin) return { ...node,
      interaction: [{ type: 'navigation', targetRoute: session.records.ledger.movementOrigin }] }
    if (node.component === 'section' && route === 'transaction' && !node.id.startsWith('movement-')) return { ...node,
      interaction: [{ type: 'set_state', stateKey: 'finance_movement', value: 'office' }, ...node.interaction ?? []] }
    if (detail && node.id === headingId) return { ...node, props: { ...node.props, text: movement.payee } }
    if (id === 'transaction_edit' && node.id === headingId && movement) return { ...node,
      props: { ...node.props, text: `Edit ${movement.payee}` } }
    if (id === 'transaction_delete' && node.id === 'paragraph_649' && movement) return { ...node,
      props: { ...node.props, text: `Remove ${movement.payee} · ${financeMoney(movement.amount, movement.currency)}`
        + ` from ${movement.account}. Any receipt remains available.` } }
    if (id === 'locked_transaction' && node.id === 'alert_896' && movement) return { ...node,
      props: { ...node.props, text: `${movement.payee} is included in a completed reconciliation.`
        + ' Reopen that statement before editing this transaction.' } }
    if (detail && node.id === 'paragraph_1801' && movement) return movement.splits ? movementTable(session, movement)
      : { ...node, props: { ...node.props,
        text: `${movement.date} · ${financeMoney(movement.amount, movement.currency)} · ${movement.category}` } }
    if (detail && node.component === 'table' && id !== 'transaction_history') return { ...node,
      presentation: { kind: 'facts', label: 'c0', value: 'c1', numericRows: [2] },
      props: { ...node.props, rows: detailRows(session, movement) } }
    if (id === 'transaction_history' && node.component === 'table' && movement) return { ...node, props: { ...node.props,
      columns: [{ key: 'c0', label: 'Record history' }, { key: 'c1', label: 'Reference' }],
      rows: (movement.history ?? ['Existing entry']).map(text => ({ c0: text, c1: movement.id })) } }
    if (id === 'transaction_history' && ['paragraph', 'timeline'].includes(node.component) && !node.pane && movement) {
      return node.component === 'timeline' ? null : { ...node, props: { ...node.props,
        text: `${movement.id} · ${movement.history?.join(' · ') ?? 'Existing entry'}` } }
    }
    if (detail && node.component === 'badge' && movement) return { ...node, props: { ...node.props,
      text: `${movement.kind ?? (Number(movement.amount) < 0 ? 'Expense' : 'Income')} · ${movement.date}`
        + (movementLocked(session, movement.id) ? ' · Reconciled' : '') } }
    if (detail && node.component === 'section' && route?.startsWith('receipt_')
      && movement?.evidenceId !== 'office' && movement?.evidenceId !== 'harbour') return null
    if (detail && movement?.evidenceId === 'harbour' && route === 'receipt_ready') return null
    if (detail && id === 'transaction' && movement?.id !== 'office'
      && ['button_615', 'paragraph_3709'].includes(node.id)) return null
    if (id === 'transaction_history' && node.id === 'list_671' && movement) return { ...node, props: { ...node.props,
      items: (movement.history ?? ['Existing entry']).map(text => ({ title: text, text: movement.id })) } }
    if (id === 'transaction_history' && node.id === 'button_672' && !movement?.importId) return null
    if (id === 'income_new' && node.children?.some(child => child.id === 'input_2206')) return { ...node,
      children: node.children.flatMap(child => child.id === 'input_2206' ? [child, { id: 'finance-income-account', component: 'select',
        props: { labelKey: 'configuration.incomeAccount', value: 'main', options: settingsAccountOptions(session) } },
      { id: incomeCategoryField, component: 'select',
        props: { labelKey: 'configuration.incomeCategory', value: newFinanceCategory(session, 'income', 'Income')?.id ?? '',
          options: financeCategoryOptions(session, 'Income') } }] : [child]) }
    if (id === 'income_saved' && node.id === 'paragraph_2209' && movement) return movementTable(session, movement)
    if (id === 'transaction_new' && node.id === 'select_624') {
      const income = financeField(session, id, 'select_617', 'Expense') === 'Income'
      return { ...node, props: { ...node.props, options: financeCategoryOptions(session, income ? 'Income' : 'Expense'),
        value: newFinanceCategory(session, financeField(session, id, 'select_624', income ? 'income' : 'office'),
          income ? 'Income' : 'Expense')?.id ?? '' } }
    }
    if (id === 'transaction_edit' && node.id === 'select_641' && movement) return { ...node,
      props: { ...node.props, options: [{ value: movement.categoryId ?? movement.category, label: movement.category },
        ...financeCategoryOptions(session, movement.kind === 'income' ? 'Income' : 'Expense')
          .filter(item => item.value !== (movement.categoryId ?? movement.category))] } }
    if (['select_619', 'select_642', 'select_677', 'select_678'].includes(node.id)) {
      const movementCurrency = id === 'transaction_edit' ? movement?.currency : undefined
      const transfer = id === 'transfer_new' ? session.records.ledger.transferReview : undefined
      const accounts = financeAccounts(session).filter(item => (!item.archived
        || id === 'transaction_edit' && item.id === movement?.accountId
        || node.id === 'select_677' && item.id === transfer?.fromId
        || node.id === 'select_678' && item.id === transfer?.toId)
        && (!movementCurrency || movementCurrency === item.currency))
      return { ...node, props: { ...node.props, options: accounts.map(item => ({ value: item.id,
        label: settingsAccountLabel(session, item.id) })),
        ...node.id === 'select_642' ? { value: ledgerTransactionFields(id, session).select_642 } : {} } }
    }
    if (['input_621', 'input_638'].includes(node.id)) {
      const account = ledgerAccountFromOption(session, financeField(session, id, id === 'transaction_new' ? 'select_619' : 'select_642',
        id === 'transaction_new' ? ledgerAccountOption(session, 'main') : ledgerTransactionFields(id, session).select_642))
      return { ...node, props: { ...node.props, label: `Amount · ${account?.currency ?? 'GBP'}` } }
    }
    if (['office_split', 'transaction_split'].includes(id) && node.id === 'paragraph_661' && movement) {
      const defaults = ledgerTransactionFields(id, session)
      const amounts = ['input_654', 'input_657'].map(key =>
        ledgerMinor(financeField(session, id, key, defaults[key]), movement.currency))
      const remaining = Math.abs(ledgerMinor(movement.amount, movement.currency)!)
        - amounts.reduce<number>((sum, amount) => sum + (amount ?? 0), 0)
      return { ...node, props: { ...node.props, text: `Remaining: ${financeMoney(ledgerAmount(remaining, movement.currency), movement.currency)}` } }
    }
    return node
  })
  if (detail && movement?.evidenceId === 'harbour') screen = appendFinanceContent(screen, [financeRecordRow(
    'ledger-harbour-evidence', 'Harbour Cafe receipt', 'Source for this transaction', '£24.60', 'harbour_source')])
  return projectTransfer(screen, id, session)
}
const hasRecord = (node: MockNode): boolean => isFinanceRecord(node) || Boolean(node.children?.some(hasRecord))
const projectTransfer = (screen: MockScreen, id: string, session: FinanceSession): MockScreen => {
  if (!['transfer', 'transfer_confirm', 'transfer_new', 'card_payment', 'card_payment_review',
    'card_payment_recorded'].includes(id)) return screen
  if (id === 'card_payment') return mapFinanceScreen(screen, node => node.id === 'button_2916'
    ? { ...node, props: { ...node.props, label: '', labelKey: 'transferReview.reviewCard' } } : node)
  const ledger = session.records.ledger
  const transfer = ['transfer_confirm', 'card_payment_review'].includes(id) ? ledger.transferReview
    : ledger.transfers[ledger.selectedTransferId]
  if (id === 'transfer_new') {
    const defaults = ledgerTransferFields(id, session)
    const get = (key: string, fallback: string) => financeField(session, id, key, defaults[key] ?? fallback)
    const from = ledgerAccountFromOption(session, get('select_677', ledgerAccountOption(session, 'main')))
    const to = ledgerAccountFromOption(session, get('select_678', ledgerAccountOption(session, 'eur')))
    return mapFinanceScreen(screen, node => {
      if (node.id === 'paragraph_686') return { ...node, props: { ...node.props,
        textKey: 'transferReview.feeHelp', textValues: { fee: financeMoney(get('input_683', '2.50'), from?.currency ?? 'GBP') } } }
      if (node.id === 'input_680') return { ...node, props: { ...node.props, label: `Amount sent · ${from?.currency ?? 'GBP'}` } }
      if (node.id === 'input_683') return { ...node, props: { ...node.props, label: `Fee · ${from?.currency ?? 'GBP'}` } }
      return node.id === 'input_681' ? { ...node, props: { ...node.props,
        label: `Amount received · ${to?.currency ?? 'EUR'}`, readOnly: from?.currency === to?.currency,
        ...from?.currency === to?.currency ? { value: get('input_680', '100.00') } : {},
      } } : node
    })
  }
  if (!transfer) return screen
  const from = financeAccount(session, transfer.fromId)!, to = financeAccount(session, transfer.toId)!
  const rows = [
    { c0: 'From account', labelKey: 'transferReview.from', c1: settingsAccountLabel(session, from.id) },
    { c0: 'To account', labelKey: 'transferReview.to', c1: settingsAccountLabel(session, to.id) },
    { c0: 'Amount sent', labelKey: 'transferReview.sent', c1: financeMoney(transfer.sent, from.currency) },
    { c0: 'Amount received', labelKey: 'transferReview.received', c1: financeMoney(transfer.received, to.currency) },
    { c0: 'Transfer fee', labelKey: 'transferReview.fee', c1: financeMoney(transfer.fee, from.currency) },
    { c0: 'Date', labelKey: 'transferReview.date', c1: transfer.date },
  ]
  const heading = screen.content[0]?.children?.find(node => node.component === 'heading')?.id
  return mapFinanceScreen(screen, node => {
    if (node.component === 'table') return { ...node,
      presentation: { kind: 'facts', label: 'c0', value: 'c1', numericRows: [2, 3, 4] },
      props: { ...node.props, rows, columns: [{ key: 'c0', label: 'Field' }, { key: 'c1', label: 'Value' }] } }
    if (node.id === 'paragraph_2923') return { ...node, props: { textKey: 'transferReview.recorded',
      textValues: { date: transfer.date, from: settingsAccountLabel(session, from.id),
        to: settingsAccountLabel(session, to.id),
        sent: financeMoney(transfer.sent, from.currency), received: financeMoney(transfer.received, to.currency) } } }
    if (node.id === heading && id === 'transfer') return { ...node, props: { ...node.props,
      text: `${settingsAccountLabel(session, from.id)} → ${settingsAccountLabel(session, to.id)}` } }
    if (node.id === 'badge_693') return { ...node, props: { ...node.props, text: `Linked transfer · ${transfer.date}` } }
    if (['paragraph_695', 'paragraph_2924'].includes(node.id)) return { ...node, props: { ...node.props,
      text: `${transfer.date} · ${from.currency} / ${to.currency}`
        + (from.currency !== to.currency ? ` · Rate ${(Number(transfer.received) / Number(transfer.sent)).toFixed(6)}` : '') } }
    if (['button_697', 'button_698'].includes(node.id)) {
      const account = node.id === 'button_697' ? from : to
      return { ...node, props: { ...node.props, label: `View ${account.name}` }, interaction: [
        { type: 'set_state', stateKey: 'finance_account', value: account.id },
        { type: 'navigation', targetRoute: ledgerAccountRoute(account.id) },
      ] }
    }
    return node
  })
}
