import { financeField, type FinanceCommand, type FinanceSession, type FinanceTransition } from './finance-records'
import { receiptDraftValues, receiptForScreen } from './receipt-editor'
import { currencyPrecision, putReceipt, receiptLineTotals, receiptMinor, setReceiptLineEditor, type ReceiptLine } from './receipt-model'

const newLineTax = (session: FinanceSession): string => {
  const choice = receiptDraftValues('receipt_review', session).taxTreatment
  return ({ '20% VAT': 'Standard VAT', 'Zero rated': 'Zero rated', Exempt: 'Exempt' } as Record<string, string>)[choice]
    ?? 'Standard VAT'
}

export const receiptLineValues = (screen: string, session: FinanceSession): Record<string, string> => {
  if (!['receipt_lines', 'receipt_line_new'].includes(screen)) return {}
  const receipt = receiptForScreen(screen, session), domain = session.records.receipts
  const editor = domain.lineEditors[receipt.id]
  const line = editor ? editor.line
    : screen === 'receipt_lines' ? receipt.lines[0] : undefined
  const totals = line && receiptLineTotals(line, receipt.values.currency)
  if (screen === 'receipt_line_new') return { input_336: line?.description ?? '', input_337: line?.quantity ?? '1',
    input_338: line?.price ?? '', select_340: line?.tax === '20%' ? 'Standard VAT' : line?.tax ?? 'Standard VAT',
    input_327: editor?.net ?? (totals ? (totals.net / 10 ** currencyPrecision(receipt.values.currency))
      .toFixed(currencyPrecision(receipt.values.currency)) : ''), input_328: line?.tax ?? '' }
  return { input_324: line?.quantity ?? '', input_325: line?.price ?? '',
    input_327: editor?.net ?? (totals ? (totals.net / 10 ** (receipt.values.currency.startsWith('KWD') ? 3
      : receipt.values.currency.startsWith('JPY') ? 0 : 2)).toFixed(receipt.values.currency.startsWith('KWD') ? 3
      : receipt.values.currency.startsWith('JPY') ? 0 : 2) : ''), input_328: line?.tax ?? '' }
}
export const editReceiptLineField = (session: FinanceSession, screen: string,
  id: string, value: string): FinanceSession | undefined => {
  const keys: Record<string, keyof ReceiptLine | 'net'> = screen === 'receipt_line_new'
    ? { input_336: 'description', input_337: 'quantity', input_338: 'price', select_340: 'tax', input_327: 'net', input_328: 'tax' }
    : screen === 'receipt_lines' ? { input_324: 'quantity', input_325: 'price', input_327: 'net', input_328: 'tax' } : {}
  const key = keys[id]
  if (!key) return undefined
  const receipt = receiptForScreen(screen, session)
  const editor = session.records.receipts.lineEditors[receipt.id] ?? {
    line: screen === 'receipt_lines' ? { ...receipt.lines[0]! } : { id: `${receipt.id}-line-${receipt.revision + 1}`,
      description: '', quantity: '1', price: '', tax: newLineTax(session) }, errors: {} }
  return setReceiptLineEditor(session, receipt.id, key === 'net' ? { ...editor, net: value, errors: {} }
    : { ...editor, line: { ...editor.line, [key]: value }, errors: {} })
}
export const reduceReceiptLines = (command: FinanceCommand, transition: FinanceTransition): FinanceTransition => {
  let { session, destination } = transition
  const { nodeId = '', screen } = command, receipt = receiptForScreen(screen, session)
  const domain = session.records.receipts
  if (nodeId.startsWith('receipt-line-edit:')) {
    const line = receipt.lines.find(item => item.id === nodeId.slice('receipt-line-edit:'.length))
    if (line) session = setReceiptLineEditor(session, receipt.id, { line: { ...line }, errors: {} })
  }
  if (nodeId === 'button_333') session = setReceiptLineEditor(session, receipt.id, {
    line: { id: `${receipt.id}-line-${receipt.revision + 1}`, description: '',
      quantity: '1', price: '', tax: newLineTax(session) }, errors: {},
  })
  if (nodeId === 'button_343' || nodeId === 'button_5500' || nodeId === 'receipt-line-cancel') {
    session = setReceiptLineEditor(session, receipt.id, undefined)
    session = { ...session, fields: Object.fromEntries(Object.entries(session.fields)
      .filter(([key]) => !key.startsWith('receipt_line_new:') && !key.startsWith('receipt_lines:'))) }
  }
  if (['button_342', 'button_332', 'receipt-line-remove'].includes(nodeId)) {
    const editing = domain.lineEditors[receipt.id]?.line
    const existing = editing && receipt.lines.some(item => item.id === editing.id)
    const initial = receiptLineValues(screen, session)
    const read = (id: string) => financeField(session, screen, id, initial[id] ?? '')
    const line: ReceiptLine = screen === 'receipt_line_new' ? {
      id: editing?.id ?? `${receipt.id}-line-${receipt.revision + 1}`, description: read('input_336'),
      quantity: read('input_337'), price: read('input_338'), tax: read(existing ? 'input_328' : 'select_340'),
    } : { id: editing?.id ?? receipt.lines[0]?.id ?? `${receipt.id}-paper`,
      description: editing?.description ?? receipt.lines[0]?.description ?? 'Paper',
      quantity: read('input_324'), price: read('input_325'), tax: read('input_328') }
    const errors: Record<string, string> = {}, totals = receiptLineTotals(line, receipt.values.currency)
    if (!line.description.trim()) errors.input_336 = 'required'
    if (!/^\d+(?:\.\d{1,6})?$/.test(line.quantity) || !Number.isFinite(Number(line.quantity))
      || Number(line.quantity) <= 0) errors[screen === 'receipt_lines' ? 'input_324' : 'input_337'] = 'quantity'
    if (receiptMinor(line.price, receipt.values.currency) === undefined || !totals) {
      errors[screen === 'receipt_lines' ? 'input_325' : 'input_338'] = 'amount'
    }
    if ((screen === 'receipt_lines' || existing) && receiptMinor(read('input_327'), receipt.values.currency) !== totals?.net) {
      errors.input_327 = 'lineNet'
    }
    if (nodeId !== 'receipt-line-remove' && Object.keys(errors).length) return { destination: screen,
      session: setReceiptLineEditor(session, receipt.id, { line, net: domain.lineEditors[receipt.id]?.net, errors }) }
    if (receipt.status === 'Deleted') return { session, destination: 'receipt_deleted' }
    const lines = nodeId === 'receipt-line-remove' ? receipt.lines.filter(item => item.id !== line.id)
      : receipt.lines.some(item => item.id === line.id) ? receipt.lines.map(item => item.id === line.id ? line : item)
        : [...receipt.lines, line]
    const changed = JSON.stringify(lines) !== JSON.stringify(receipt.lines)
    session = putReceipt(session, { ...receipt, lines, status: changed ? 'Needs review' : receipt.status,
      revision: receipt.revision + (changed ? 1 : 0), history: changed ? [{ title: 'Line items saved',
        text: lines.map(item => item.description).join(', ') }, ...receipt.history] : receipt.history })
    session = setReceiptLineEditor(session, receipt.id, undefined)
    session = { ...session, fields: Object.fromEntries(Object.entries(session.fields)
      .filter(([key]) => !key.startsWith('receipt_line_new:') && !key.startsWith('receipt_lines:'))) }
    destination = nodeId === 'button_332' ? 'receipt_review' : 'receipt_lines'
  }
  return { session, destination }
}
