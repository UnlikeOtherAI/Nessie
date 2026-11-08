import { invoiceForScreen } from './invoice-identity'
import { appendFinanceContent, financeMoney, financeParagraph, financeRecordRow, mapFinanceScreen,
  replaceFinanceBody, type FinanceSession } from './finance-records'
import { financeAccounts, financeMovement, financeMovements, ledgerMinor } from './ledger-model'
import { ledgerMovementForScreen } from './ledger-identity'
import { cashAllocations } from './cash-allocation-policy'
import { cashButton } from './cash-handoff-presentation'
import { correctionsFor } from './cash-correction'
import { receiptForScreen } from './receipt-editor'
import type { MockNode, MockScreen } from './mock-types'

const paymentScreens = ['invoice_payment', 'supplier_payment', 'power_payment', 'calendar_invoice_payment',
  'calendar_power_payment', 'tag_studio_power_payment', 'refund', 'calendar_refund']
const cashScreens = ['transaction', 'transaction_edit', 'transaction_delete', 'transaction_history', ...paymentScreens]
export const projectCashIntegrity = (source: MockScreen, id: string, session: FinanceSession): MockScreen => {
  let screen = source
  const ledger = session.records.ledger, movement = ledgerMovementForScreen(session, id)
  if (movement && cashScreens.includes(id)) {
    screen = appendFinanceContent(screen, cashAllocations(session, movement.id).map(item => ({
      ...cashButton(`cash-allocation-open:${item.id}`, 'reviewAllocation', item.recordId === 'sp224'
    ? 'supplier_payment'
        : item.recordId === 'cn1082' ? 'refund' : 'invoice_payment'),
      props: { labelKey: 'cashJoins.reviewAllocation', labelValues: { record: item.recordId === 'sp224' ? 'SP-224'
        : item.recordId === 'cn1082' ? 'CN-1082' : session.records.business.invoices[item.recordId]?.reference ?? item.recordId } },
    })))
    if (paymentScreens.includes(id)) screen = appendFinanceContent(screen, [cashButton('cash-edit', 'editCash',
    'transaction_edit'),
      cashButton('cash-delete', 'deleteCash', 'transaction_delete')])
    const corrections = correctionsFor(session, movement.id)
    screen = appendFinanceContent(screen, corrections.map(item => financeRecordRow(`cash-correction-open:${item.id}`,
      item.reason, `${item.date} · ${item.original.reference}`, financeMoney(financeMovement(session,
    item.movementId)?.amount ?? '0',
        item.original.currency), 'transaction')))
    if (corrections.length && ['transaction', 'transaction_history'].includes(id)) {
      screen = appendFinanceContent(screen, [cashButton('cash-correction-another', 'anotherCorrection',
    'expense_correction')])
    }
    if (movement.correctionOf && financeMovement(session, movement.correctionOf)) {
      screen = appendFinanceContent(screen, [cashButton('cash-correction-original', 'originalEntry', 'transaction')])
    }
  }
  if (['receipt_ready_linked', 'linked_receipt_edit'].includes(id)) {
    const receipt = receiptForScreen(id, session), cash = receipt.movementId
    && financeMovement(session, receipt.movementId)
    const net = cash && ledgerMinor(cash.amount, cash.currency)! + financeMovements(session)
      .filter(row => row.correctionOf === cash.id).reduce((sum, row) => sum + ledgerMinor(row.amount, row.currency)!, 0)
    if (cash && cash.kind === 'expense' && receipt.values.currency.startsWith(cash.currency)
      && ledgerMinor(receipt.values.total, cash.currency) !== -(net ?? 0)) {
      screen = appendFinanceContent(screen, [{ ...financeParagraph('cash-receipt-independent', ''),
        props: { textKey: 'cashJoins.evidenceDifference' } }, cashButton('cash-receipt-correction',
    'reviewCorrection', 'expense_correction')])
    }
  }
  if (id === 'locked_transaction' && movement && movement.kind !== 'expense') screen = mapFinanceScreen(screen,
    node => node.id === 'button_898' ? null : node)
  if (['expense_correction', 'expense_correction_review', 'expense_correction_done'].includes(id)) {
    const review = id === 'expense_correction_done' ? ledger.corrections[ledger.selectedCorrectionId ?? '']
      : ledger.correctionReview
    const original = review?.original ?? movement
    screen = mapFinanceScreen(screen, node => {
      if (node.component === 'heading' && node.props?.level === 1) return { ...node, props: { ...node.props,
        text: `${original?.payee ?? ''} · correction` } }
      if (node.id === 'input_3228') return { ...node, props: { ...node.props,
        label: String(node.props?.label ?? '').replace('GBP', original?.currency ?? 'GBP') } }
      if (node.id === 'paragraph_3226' && original) return { ...node, props: { ...node.props,
        text: `${original.reference} · ${original.date} · ${original.account} · `
          + `${financeMoney(original.amount, original.currency)} · ${original.category}`,
      } }
      if (id === 'expense_correction' && node.id === 'paragraph_3230') {
        return { ...node, props: { textKey: 'cashJoins.correctionHelp' } }
      }
      return node
    })
    if (id !== 'expense_correction') {
      const nodes: MockNode[] = []
      if (review) nodes.push({ id: 'cash-correction-facts', component: 'table', props: { presentation: 'facts',
        columns: [{ key: 'c0', label: 'Item' }, { key: 'c1', label: 'Value' }], rows: [
          { c0: 'Original entry', c1: `${review.original.reference} · ${review.original.date} · `
            + financeMoney(review.original.amount, review.original.currency) },
          { c0: 'Previous total', c1: financeMoney(review.previousTotal, review.original.currency) },
          { c0: 'Correct total', c1: financeMoney(review.correctedTotal, review.original.currency) },
          { c0: 'Dated correction', c1: `${review.date} · ${financeMoney((Number(review.previousTotal)
            - Number(review.correctedTotal)).toFixed(3), review.original.currency)}` },
          { c0: 'Reason', c1: review.reason },
        ] } })
      const visit = (items: MockNode[]): MockNode[] => items.flatMap(node => node.pane
    ? [] : [node, ...visit(node.children ?? [])])
      nodes.push(...visit(screen.content.slice(2)).filter(node => node.component === 'button'
        && (review || node.id !== 'button_3234')))
      screen = replaceFinanceBody(screen, nodes)
    }
  }
  // New business cash uses the same active account/currency choices as ledger entry creation.
  const currencies: Record<string, string> = { payment_new_015: session.records.business.invoices[invoiceForScreen(id, session) ?? 'inv015']?.currency ?? 'GBP',
    invoice_design_payment: session.records.business.invoices[invoiceForScreen(id, session) ?? 'inv015']?.currency ?? 'GBP',
    invoice_remainder_payment: session.records.business.invoices[invoiceForScreen(id, session) ?? 'inv015']?.currency ?? 'GBP' }
  const accountFields = ['select_1892', 'select_2772', 'select_1767', 'select_2062', 'select_2428']
  screen = mapFinanceScreen(screen, node => accountFields.includes(node.id) ? { ...node, props: { ...node.props,
    options: financeAccounts(session).filter(account => !account.archived
    && account.currency === (currencies[id] ?? 'GBP'))
      .map(account => `${account.name} · ${account.currency}`),
  } } : node)
  return screen
}
