import { invoiceCreditReason } from './credit-documents'
import { invoiceForScreen } from './business-projection'
import { invoiceStatus, invoiceTotals, minorUnits, movementAllocationBalance, settlements } from './business-model'
import { financeButton, financeField, financeMoney, financeParagraph, mapFinanceScreen,
  replaceFinanceBody, type FinanceSession } from './finance-records'
import { financeMovement, ledgerAmount } from './ledger-model'
import { settlementFieldValues } from './business-settlement'
import { settingsAccountLabel } from './configuration-references'
import { visibleNode, type MockNode, type MockScreen } from './mock-types'

const family = new Set(['customer_refund', 'customer_refund_done', 'customer_refund_existing',
  'paid_invoice_credit', 'paid_refund_done', 'paid_refund_link', 'paid_refund_new',
  'paid_refund_pick', 'payment_create', 'payment_invalid', 'payment_link_013', 'payment_link_confirm',
  'payment_new', 'payment_new_013', 'payment_new_015', 'payment_overage', 'payment_overage_done',
  'payment_overage_review', 'payment_pick', 'payment_pick_013', 'payment_review_013'])
const facts = (id: string, rows: [string, string][]): MockNode => ({ id, component: 'table',
  presentation: { kind: 'facts', label: 'c0', value: 'c1' }, props: {
    columns: [{ key: 'c0', label: 'Item' }, { key: 'c1', label: 'Value' }],
    rows: rows.map(([label, value]) => ({ labelKey: `paymentTasks.${label}`, c0: label, c1: value })),
  } })
const help = (key: string): MockNode => ({ id: 'payment-task-guidance', component: 'paragraph',
  props: { textKey: `paymentTasks.${key}` } })
const bodyNodes = (screen: MockScreen, session: FinanceSession): MockNode[] => {
  const visit = (nodes: MockNode[]): MockNode[] => nodes.flatMap(node => node.pane || !visibleNode(node, session.state)
    ? [] : node.component === 'section' && node.interaction?.length
      || ['button', 'input', 'select', 'textarea'].includes(node.component) ? [node] : visit(node.children ?? []))
  return visit(screen.content.slice(2))
}
const title = (screen: MockScreen, key: string, reference: string): MockScreen => mapFinanceScreen(screen,
  node => node.component === 'heading' && node.props?.level === 1 ? { ...node,
    props: { ...node.props, textKey: `paymentTasks.${key}`, textValues: { reference } } } : node)
const candidateIds: Record<string, string> = { payment_link_confirm: 'oak014-existing', payment_link_013: 'oak013-existing',
  customer_refund_existing: 'oak-refund450', paid_refund_link: 'oak-refund1200', payment_overage: 'oak014-overage' }
const formAmounts: Record<string, string> = { payment_create: 'input_1890', payment_new_013: 'input_2770',
  payment_new_015: 'input_1765', customer_refund: 'input_2426' }

/** Reuse one field association for rendering and suppression of duplicate generic feedback. */
export const paymentTaskFieldErrors = (screen: string, session: FinanceSession): Record<string, string> => {
  const id = formAmounts[screen]
  if (!session.records.business.error || !id) return {}
  const value = financeField(session, screen, id, settlementFieldValues(screen, session)[id])
  return minorUnits(value) ? {} : { [id]: 'paymentTasks.amountError' }
}

/** Presentation of the existing settlement snapshots. No financial writes or alternate totals live here. */
export const projectPaymentTask = (source: MockScreen, id: string, session: FinanceSession,
  authored: MockScreen = source): MockScreen => {
  if (['expense_correction_review', 'expense_correction_done'].includes(id)) return mapFinanceScreen(source, node => {
    if (node.id !== 'cash-correction-facts') return node
    const labels = ['originalEntry', 'previousTotal', 'correctTotal', 'datedCorrection', 'reason']
    const review = id === 'expense_correction_done'
      ? session.records.ledger.corrections[session.records.ledger.selectedCorrectionId ?? '']
      : session.records.ledger.correctionReview
    const values: Record<string, string>[] = (node.props?.rows as Record<string, string>[])
      .map((row, index) => ({ ...row, labelKey: `paymentTasks.${labels[index]}` }))
    if (review) values.push({ c0: 'Account', c1: review.original.account, labelKey: 'paymentTasks.account' },
      { c0: 'Category', c1: review.original.category, labelKey: 'home.category' })
    return { ...node, presentation: { kind: 'facts', label: 'c0', value: 'c1', numericRows: [1, 2] },
      props: { ...node.props, rows: values } }
  })
  if (!family.has(id)) return source
  const recordId = invoiceForScreen(id, session)!
  const record = session.records.business.invoices[recordId]
  if (!record || record.deleted) return source
  const balance = settlements(session, recordId)
  const refund = id.startsWith('customer_refund') || id.startsWith('paid_refund')
  const review = ['payment_link_confirm', 'payment_link_013', 'payment_review_013', 'payment_overage_review',
    'customer_refund_existing', 'paid_refund_link', 'paid_refund_new'].includes(id)
  const result = id.endsWith('_done')
  const money = (minor: number) => financeMoney(ledgerAmount(minor, record.currency), record.currency)
  const retained = session.records.business.settlement
  const draft = retained?.recordId === recordId && (id === 'payment_review_013'
    ? retained.id.startsWith('new-payment_new_013-') : id.startsWith('payment_overage')
      ? retained.movementId === 'oak014-overage' : candidateIds[id]
        ? retained.movementId === candidateIds[id] : id === 'paid_refund_new' && retained.id === 'new-full-refund')
    ? retained : undefined
  const committed = retained?.recordId === recordId ? session.records.business.allocations[retained.id] : undefined
  const allocation = result && committed?.linked && committed.recordId === recordId
    && (id === 'payment_overage_done' ? committed.movementId === 'oak014-overage' : committed.kind === 'refund')
    ? committed : undefined
  const movement = financeMovement(session, result ? allocation?.movementId ?? ''
    : candidateIds[id] ?? draft?.movementId ?? '')
  const rows: MockNode[] = [facts('payment-invoice-facts', [
    ['invoice', `${record.reference} · Oak & Co`],
    ['status', invoiceStatus(session, record)],
    ['invoiceTotal', money(invoiceTotals(record).total)],
    [refund ? 'refundable' : 'remaining', money(refund ? balance.refundable : balance.due)],
  ])]
  const controls = bodyNodes(source, session)
  if (id === 'customer_refund' && balance.paid >= balance.total && balance.refundable > 0) controls.push({
    ...financeButton('payment-refund-options', '', 'paid_refund_pick'),
    props: { labelKey: 'paymentTasks.refundOptions', variant: 'secondary' },
  })
  if (id === 'payment_invalid') {
    // This is an authored recovery decision; its warning is not an editable-field error.
    rows.push({ id: 'payment-allocation-warning', component: 'alert', props: {
      variant: 'warning', textKey: 'paymentTasks.allocationHelp' } })
  }
  if (id === 'payment_review_013') {
    const find = (nodes: MockNode[]): MockNode | undefined => {
      for (const node of nodes) {
        if (node.id === 'alert_2928') return node
        const found = find(node.children ?? [])
        if (found) return found
      }
      return undefined
    }
    const warning = find(authored.content)
    if (warning) rows.push(warning)
  }
  if (movement) {
    const cash = movementAllocationBalance(session, movement.id)
    const amount = result ? allocation?.amount : draft?.movementId === movement.id
      ? minorUnits(draft.allocation ?? draft.amount) : undefined
    rows.push(facts('payment-cash-facts', [
      ['transaction', movement.reference], ['date', movement.date],
      ['account', settingsAccountLabel(session, movement.accountId ?? '')],
      ['cashAmount', financeMoney(movement.amount, movement.currency)],
      ...amount !== undefined ? [['allocated', money(amount)] as [string, string]] : [],
      [result ? 'unallocated' : 'availableBefore', money(cash.unallocated)],
    ]))
  } else if (review && draft && !draft.movementId) {
    rows.push(facts('payment-draft-facts', [['amount', financeMoney(draft.amount, draft.currency)],
      ['date', draft.date], ['account', settingsAccountLabel(session, draft.accountId ?? '')]]))
  }
  if (id === 'paid_invoice_credit') {
    rows.push(facts('payment-credit-facts', [['paid', money(balance.paid)], ['credited', money(balance.credit)],
      ['refundable', money(balance.refundable)]]), help('creditHelp'))
  } else if (id === 'payment_overage' || id === 'payment_overage_review' || id === 'payment_overage_done') {
    rows.push(help('allocationHelp'))
  } else rows.push(help(refund ? review && id !== 'paid_refund_new' ? 'existingRefundHelp' : 'refundHelp'
    : review && movement ? 'existingPaymentHelp' : 'paymentHelp'))
  for (const [key, value] of Object.entries({ notes: record.notes, reason: invoiceCreditReason(session, record.id) })) {
    if (value) rows.push(financeParagraph(`payment-saved-${key}`, value))
  }
  let screen = replaceFinanceBody(source, [...rows, ...controls])
  screen = title(screen, result ? refund ? 'refundRecordedTitle' : 'allocationRecordedTitle'
    : review ? refund ? 'reviewRefundTitle' : 'reviewPaymentTitle'
      : id === 'paid_invoice_credit' ? 'creditTitle' : refund ? 'refundTitle' : 'paymentTitle', record.reference)
  screen = mapFinanceScreen(screen, node => node.id === 'button_2774' ? { ...node, props: { ...node.props,
    labelKey: 'paymentTasks.reviewPaymentTitle', labelValues: { reference: record.reference } } }
    : node.id === 'button_1769' ? { ...node, props: { ...node.props, labelKey: 'recordPayment' } } : node)
  // Reuse the domain's rejection and decimal contract; capacity failures keep their shared Notice.
  const errors = paymentTaskFieldErrors(id, session)
  screen = mapFinanceScreen(screen, node => errors[node.id]
    ? { ...node, props: { ...node.props, errorKey: errors[node.id] } } : node)
  return screen
}
