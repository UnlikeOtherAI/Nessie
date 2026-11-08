import { financeButton, financeRecordRow, mapFinanceScreen, type FinanceSession } from './finance-records'
import { receiptForScreen } from './receipt-editor'
import { receiptLineValues } from './receipt-lines'
import { currencyPrecision, receiptLineTotals, receiptMoney, validateReceipt } from './receipt-model'
import type { MockNode, MockScreen } from './mock-types'

/** A collection reviews committed lines; the existing dialog owns one line's draft. */
export const projectReceiptLines = (source: MockScreen, id: string, session: FinanceSession): MockScreen => {
  if (!['receipt_lines', 'receipt_line_new'].includes(id)) return source
  const receipt = receiptForScreen(id, session), currency = receipt.values.currency
  const editor = session.records.receipts.lineEditors[receipt.id]
  const existing = editor && receipt.lines.some(line => line.id === editor.line.id)
  const format = (minor: number) => receiptMoney(String(minor / 10 ** currencyPrecision(currency)), currency)
  const lineValues = receiptLineValues('receipt_line_new', session)
  const totals = receipt.lines.map(line => receiptLineTotals(line, currency))
  const net = totals.every(total => total !== undefined)
    ? totals.reduce((sum, total) => sum + total!.net, 0) : undefined
  const tax = totals.every(total => total?.tax !== undefined)
    ? totals.reduce((sum, total) => sum + total!.tax!, 0) : undefined
  const facts: MockNode = { id: 'receipt-line-totals', component: 'table',
    presentation: { kind: 'facts', label: 'c0', value: 'c1', numericRows: [0, 1, 2, 3] }, props: {
      columns: [], rows: [
        { labelKey: 'receiptLines.net', c1: net === undefined ? '—' : format(net) },
        { labelKey: 'receiptLines.tax', c1: tax === undefined ? '—' : format(tax) },
        { labelKey: 'receiptLines.total', c1: net === undefined || tax === undefined ? '—' : format(net + tax) },
        { labelKey: 'receiptLines.documentTotal', c1: receiptMoney(receipt.values.total, currency) },
      ],
    } }
  const field = (fieldId: string, label: string): MockNode => ({ id: fieldId, component: 'input', props: {
    label, value: lineValues[fieldId], errorKey: editor?.errors[fieldId]
      ? `receipts.validation.${editor.errors[fieldId]}` : undefined,
  } })
  return mapFinanceScreen(source, node => {
    if (node.pane) return node
    if (id === 'receipt_line_new') {
      if (node.component === 'heading' && node.props?.level === 1) return { ...node, props: { ...node.props,
        textKey: existing ? 'receiptLines.edit' : 'receiptLines.add' } }
      if (node.id === 'grid_339' && existing) return { ...node, children: [...node.children ?? [],
        field('input_327', 'Net amount')] }
      if (node.id === 'select_340' && existing) return field('input_328', 'Tax rate')
      if (node.id === 'input_338') return { ...node, props: { ...node.props,
        labelSuffix: ` · ${currency.slice(0, 3)}` } }
      return node
    }
    if (node.id === 'section_330') return { ...node, props: {}, children: receipt.lines.map((line, index) =>
      financeRecordRow(`receipt-line-edit:${line.id}`, line.description,
        `${line.quantity} × ${receiptMoney(line.price, currency)} · ${line.tax}`,
        totals[index]?.total === undefined ? '—' : format(totals[index]!.total!), 'receipt_line_new')) }
    if (node.id === 'paragraph_331') {
      const issue = validateReceipt(receipt, receipt.values, true).total
      return { id: node.id, component: 'stack', children: [facts,
        ...issue === 'lines' || issue === 'lineTax' ? [{ id: 'receipt-line-mismatch', component: 'alert',
          props: { variant: 'warning', textKey: `receipts.validation.${issue}` } } as MockNode] : []] }
    }
    if (node.id === 'button_332') return { ...financeButton('receipt-lines-done', '', 'receipt_review'),
      props: { labelKey: 'receiptLines.returnToReceipt', variant: 'primary' } }
    return node
  })
}
