import { financeMovement } from './ledger-model'
import { appendFinanceContent, financeButton, financeMoney, financeParagraph, financeRecordRow, mapFinanceScreen,
  type FinanceSession } from './finance-records'
import { invoiceTotals, invoiceStatus, lineTotals, movementAllocationBalance, settlements, selectInvoice,
  type InvoiceId,
  type Invoice } from './business-model'
import { invoiceEditorScreens, invoiceHome } from './invoice-editor'
import { supplierRouteId } from './supplier-record'
import { visibleNode, type MockNode, type MockScreen, type MockState } from './mock-types'
import { currencyCode, getReceipt, receiptMinor, receiptMoney } from './receipt-model'
import { paymentAllocationId } from './cash-allocation-policy'

const allNodes = (nodes: MockNode[], state?: MockState): MockNode[] => nodes.flatMap(node => node.pane
  || state && !visibleNode(node, state) ? []
  : [node, ...allNodes(node.children ?? [], state)])
const body = (screen: MockScreen, children: MockNode[]): MockScreen => {
  const split = screen.content.find(node => node.component === 'split')
  return { ...screen, content: split ? screen.content.map(node => node !== split ? node : { ...split,
    children: split.children?.map((child, index) => index ? child : { ...child, children }) })
    : [...screen.content.slice(0, 2), ...children] }
}
const originalBody = (screen: MockScreen): MockNode[] => screen.content.find(node => node.component === 'split')
  ?.children?.[0]?.children ?? screen.content.slice(2)
const controls = (screen: MockScreen, session: FinanceSession): MockNode[] =>
  allNodes(originalBody(screen), session.state).filter(node =>
  ['button', 'input', 'textarea', 'select'].includes(node.component)
  && !node.interaction?.some(action => action.stateKey === 'finance_task')
  && node.props?.variant !== 'link')
const money = (minor: number, currency = 'GBP') => financeMoney(minor / 100, currency)
const table = (id: string, rows: Record<string, string>[],
  columns = ['Field', 'Value'], presentation: MockNode['presentation'] = { kind: 'facts', label: 'c0', value: 'c1' }): MockNode => ({
  id, component: 'table', presentation,
  props: { columns: columns.map((label, index) => ({ key: `c${index}`, label })), rows },
})
const summary = (session: FinanceSession, record: Invoice): string => {
  if (record.status === 'draft') return `Draft · ${money(invoiceTotals(record).total, record.currency)}`
  const balance = settlements(session, record.id)
  return `${invoiceStatus(session, record)} · ${money(balance.due, record.currency)} remaining`
    + (balance.refundable ? ` · ${money(balance.refundable, record.currency)} refundable` : '')
}
export const invoiceForScreen = (id: string, session?: FinanceSession): InvoiceId | undefined => {
  if (id === 'invoice_history' && session?.records.business.historyInvoiceId) return session.records.business.historyInvoiceId
  if (id === 'invoice_payment' && session) {
    const target = session.records.business.allocations[session.records.business.selectedAllocation ?? 'inv014-original']?.recordId
    if (target?.startsWith('inv')) return target as InvoiceId
  }
  if (id === 'invoice_012') return 'inv012'
  if (['invoice_overdue', 'invoice_013_paid', 'payment_new_013', 'payment_review_013', 'payment_pick_013',
    'payment_link_013', 'agent_reminder', 'reminder_sent', 'reminder_failed', 'reminder_uncertain',
    'reminder_mailbox_reconnect'].includes(id)) return 'inv013'
  if (id.startsWith('invoice_design') || id.startsWith('invoice_remainder') || ['invoice_new', 'invoice_lines',
    'invoice_line_removed', 'invoice_multiline_draft', 'invoice_draft', 'invoice_preview', 'invoice_issue',
    'invoice_issued', 'invoice_issued_preview', 'invoice_issued_pdf_request', 'invoice_issued_pdf_ready',
    'invoice_015_current', 'invoice_015_cancel', 'invoice_015_cancelled', 'invoice_015_paid', 'payment_new_015',
    'agent_send', 'agent_sent', 'invoice_delivery_failed', 'invoice_delivery_uncertain', 'invoice_mailbox_reconnect'].includes(id)) return 'inv015'
  if (id === 'invoice' || id.startsWith('invoice_') && !['invoice_settings', 'invoice_filters',
    'invoice_invalid', 'invoice_line_invalid'].includes(id) || id.startsWith('payment_')
    || id.startsWith('paid_') || id.startsWith('customer_refund')) return 'inv014'
  return undefined
}
const invoiceTable = (record: Invoice): MockNode => table('business-invoice-lines', record.lines.map(item => {
  const totals = lineTotals(item)
  return { c0: `${item.quantity} × ${item.description}`, c1: money(totals.net, record.currency),
    c2: money(totals.tax, record.currency), c3: money(totals.total, record.currency) }
}), ['Line', 'Net', 'VAT', 'Total'], { kind: 'table', numericColumns: ['c1', 'c2', 'c3'], stack: true })
const allocationRows = (session: FinanceSession, recordId: InvoiceId | 'sp224'): MockNode[] =>
  settlements(session, recordId).allocations.map(item => {
    const movement = financeMovement(session, item.movementId)
    return financeRecordRow(`business-allocation-${item.id}`, movement?.reference ?? item.movementId,
      `${movement?.date ?? ''} · ${movement?.account ?? ''} · ${item.linked ? 'Allocated' : 'Unallocated'} · ${item.kind}`,
      money(item.amount, movement?.currency), recordId === 'sp224' ? 'supplier_payment' : 'invoice_payment')
  })
const candidateRows = (session: FinanceSession, movementId: string, id: string, route: string): MockNode[] => {
  const movement = financeMovement(session, movementId)
  if (!movement) return []
  const available = movementAllocationBalance(session, movementId).unallocated
  if (id.startsWith('business-reviewed-')) return [financeParagraph(id,
    `${movement.reference} · ${movement.date} · ${movement.account} · ${financeMoney(movement.amount, movement.currency)}`)]
  return available > 0 ? [financeRecordRow(id, `${movement.reference} · ${movement.payee}`,
    `${movement.date} · ${movement.account} · Unallocated`, money(available, movement.currency), route)] : []
}
const invoiceRow = (session: FinanceSession, record: Invoice): MockNode => financeRecordRow(
  `business-invoice-${record.id}`, `${record.reference} · Oak & Co`, `${summary(session, record)} · due ${record.due}`,
  money(invoiceTotals(record).total, record.currency), record.id === 'inv015' ? invoiceHome(session)
    : record.id === 'inv013' ? settlements(session, 'inv013').due ? 'invoice_overdue' : 'invoice_013_paid'
      : record.id === 'inv012' ? 'invoice_012' : 'invoice')
const filteredInvoices = (session: FinanceSession): Invoice[] => Object.values(session.records.business.invoices)
  .filter(record => !record.deleted && (session.records.business.filter.currency === 'All'
    || record.currency === session.records.business.filter.currency)
    && (session.records.business.filter.status === 'All'
      || invoiceStatus(session, record) === session.records.business.filter.status))

const projectInvoices = (screen: MockScreen, id: string, session: FinanceSession): MockScreen | undefined => {
  if (['invoices', 'invoices_page_2', 'clients_customer'].includes(id)) {
    const records = id === 'clients_customer' ? Object.values(session.records.business.invoices)
      .filter(record => record.id !== 'inv012' && !record.deleted) : filteredInvoices(session)
    return body(screen, [...controls(screen, session), { id: 'business-invoices', component: 'section',
      layout: { separators: 'between' }, children: records.map(record => invoiceRow(session, record)) }])
  }
  const recordId = invoiceForScreen(id, session)
  if (!recordId) return undefined
  const b = session.records.business
  const record = invoiceEditorScreens.includes(id) || ['invoice_line_removed', 'invoice_design_only'].includes(id)
    || id === 'invoice_preview' && b.preview ? b.preview && id === 'invoice_preview' ? b.preview : b.invoiceDraft
      : selectInvoice(session, recordId)
  const balance = settlements(session, recordId)
  const totals = invoiceTotals(record)
  const settingsLabels: Record<string, string> = { input_2473: 'Legal business name', input_2474: 'Business address',
    input_2475: 'Tax registration', input_2476: 'Payment instructions', input_2477: 'Bank account / IBAN' }
  const rows = [financeParagraph('business-invoice-identity', `${record.reference} · Oak & Co · ${record.currency}`),
    financeParagraph('business-invoice-status', summary(session, record)),
    table('business-invoice-header', [{ c0: 'Issue date', c1: record.issued }, { c0: 'Due date', c1: record.due }]),
    invoiceTable(record), table('business-invoice-totals', [
      { c0: 'Net', c1: money(totals.net, record.currency) }, { c0: 'VAT', c1: money(totals.tax, record.currency) },
      { c0: 'Invoice total', c1: money(totals.total, record.currency) },
      ...record.status !== 'draft' ? [{ c0: 'Paid', c1: money(balance.paid, record.currency) },
        { c0: 'Still due', c1: money(balance.due, record.currency) }] : [],
      ...balance.credit ? [{ c0: 'Credit', c1: money(balance.credit, record.currency) }] : [],
      ...balance.refunded ? [{ c0: 'Refunded', c1: money(balance.refunded, record.currency) }] : [],
      ...balance.refundable ? [{ c0: 'Refundable', c1: money(balance.refundable, record.currency) }] : [],
    ], undefined, { kind: 'facts', label: 'c0', value: 'c1', numericRows: [0, 1, 2, 3, 4, 5, 6, 7] }),
    ...record.notes ? [financeParagraph('business-invoice-notes', record.notes)] : [],
    ...record.creditReason ? [financeParagraph('business-credit-reason', record.creditReason)] : [],
    ...record.cancellationReason ? [financeParagraph('business-cancellation-reason', record.cancellationReason)] : []]
  let actions = controls(screen, session)
  const focusedTask = id.startsWith('payment_') || id.startsWith('customer_refund') || id.startsWith('paid_')
    || ['invoice_credit', 'invoice_credit_review', 'invoice_cancel', 'invoice_015_cancel',
      'agent_send', 'agent_sent', 'agent_reminder', 'reminder_sent'].includes(id)
  if (focusedTask) rows.splice(2, 3)
  if (id.includes('preview') || id.endsWith('_pdf')) rows.push(table('business-document-issuer',
    Object.entries(settingsLabels).map(([key, label]) => ({ c0: label,
      c1: (record.status === 'draft' ? b.settings : record.issuer)[key]! }))))
  if (recordId === 'inv015' && !invoiceEditorScreens.includes(id) && record.status !== 'draft') {
    actions = actions.filter(node => !['button_969', 'button_3434'].includes(node.id))
  }
  if (id === 'invoice_lines') actions = actions.filter(node => {
    const lineId = ['input_2076', 'input_2077', 'input_2078', 'select_2080', 'button_2081'].includes(node.id) ? 'design'
      : ['input_2083', 'input_2084', 'input_2085', 'select_2087', 'button_2088'].includes(node.id) ? 'handbook' : undefined
    return !lineId || record.lines.some(item => item.id === lineId)
  })
  if (['invoice', 'invoice_paid', 'invoice_history', 'invoice_issued', 'invoice_015_paid', 'invoice_013_paid',
    'invoice_overdue', 'invoice_design_issued', 'invoice_remainder_issued', 'invoice_design_paid',
    'invoice_remainder_paid'].includes(id)) rows.push(...allocationRows(session, recordId))
  if (['customer_refund_done', 'paid_refund_done'].includes(id)) rows.push(...allocationRows(session, recordId)
    .filter(node => node.id.includes('refund')))
  if (id === 'invoice_history') rows.push(...record.history.map((text, index) => financeParagraph(`business-history-${index}`, text)))
  if (['invoice_issued', 'invoice_015_paid', 'invoice_015_cancelled', 'invoice_design_issued',
    'invoice_remainder_issued', 'invoice_overdue', 'invoice_013_paid'].includes(id)) {
    rows.push(financeButton(`business-history-${recordId}`, 'History', 'invoice_history'))
  }
  if (id === 'invoice') {
    actions = actions.filter(node => !['button_3959', 'button_3960'].includes(node.id))
    if (balance.refundable > 0) rows.push(financeButton('business-refund-entry', 'Record refund', 'customer_refund'))
  }
  if (['invoice_issued', 'invoice_design_issued', 'invoice_remainder_issued'].includes(id)
    && balance.due > 0 && record.status === 'issued'
    && !actions.some(node => node.id === 'button_975')) {
    rows.push(financeButton('business-record-invoice-payment', 'Record payment', recordId === 'inv015'
      && record.lines.length === 1 ? id.replace('_issued', '_payment') : 'payment_new_015'))
  }
  if (id === 'payment_new') rows.push(financeButton('business-overage-entry', 'Allocate an incoming receipt', 'payment_overage'))
  if (id === 'payment_pick') rows.push(...candidateRows(session, 'oak014-existing', 'section_1881', 'payment_link_confirm'))
  if (id === 'payment_pick_013') rows.push(...candidateRows(session, 'oak013-existing', 'section_3273', 'payment_link_013'))
  if (id === 'paid_refund_pick') rows.push(...candidateRows(session, 'oak-refund1200', 'section_3301', 'paid_refund_link'))
  const existing: Record<string, string> = { payment_link_confirm: 'oak014-existing', payment_link_013: 'oak013-existing',
    customer_refund_existing: 'oak-refund450', paid_refund_link: 'oak-refund1200' }
  if (existing[id]) rows.push(...candidateRows(session, existing[id]!, `business-reviewed-${id}`, id))
  if (id === 'invoice_credit_review' && b.creditDraft) rows.push(financeParagraph('business-credit-review',
    `Credit ${money(b.creditDraft.amount, record.currency)} · ${b.creditDraft.reason}`))
  if (id === 'invoice_payment') {
    const allocation = b.allocations[paymentAllocationId(session, screen.id.replace(/^m_/, ''))]
    const movement = allocation && financeMovement(session, allocation.movementId)
    rows.splice(0, rows.length, ...allocation && movement ? [financeParagraph('business-payment-readback',
      `${movement.reference} · ${money(allocation.amount, movement.currency)} · ${movement.date} · ${movement.account}`
      + ` · ${allocation.linked ? 'Allocated' : 'Unallocated'} · ${allocation.movementId}`),
    financeButton('business-payment-cash', 'View account', 'transaction'),
    financeButton('business-payment-invoice', 'View invoice', allocation.recordId === 'inv015' ? invoiceHome(session)
      : allocation.recordId === 'inv013' ? 'invoice_overdue' : 'invoice') ] : [])
    actions = actions.filter(node => node.id !== 'button_1013')
  }
  const delivery = b.deliveries[`${recordId}-${recordId === 'inv013' ? 'reminder' : 'send'}`]
  if (!delivery && ['agent_send', 'invoice_design_send', 'invoice_remainder_send'].includes(id)) {
    rows.push(table('business-delivery-review', [
      { c0: 'To', c1: 'accounts@oak.example' }, { c0: 'Subject', c1: `Invoice ${record.reference}` },
      { c0: 'Attachment', c1: `${record.reference}.pdf · ${money(totals.total, record.currency)}` },
    ]))
  }
  if (delivery && ['agent_send', 'agent_sent', 'agent_reminder', 'reminder_sent', 'invoice_design_sent',
    'invoice_remainder_sent', 'invoice_delivery_uncertain', 'reminder_uncertain'].includes(id)) {
    rows.push(financeParagraph('business-delivery-readback', `${delivery.recipient} · ${delivery.subject}`
        + `\n${delivery.message}\n${delivery.reference}.pdf · ${money(delivery.amount, delivery.currency)}`
        + (delivery.localOnly ? '' : '\nSent')))
      if (delivery.localOnly) rows.push({ id: 'business-delivery-local', component: 'paragraph',
        props: { textKey: 'agentTasks.messageRecorded' } })
    actions = actions.filter(node => !['input_1715', 'input_2459', 'textarea_2939', 'button_1717', 'button_2462',
      'button_3443'].includes(node.id))
  }
  if (b.settlement && ['payment_review_013', 'supplier_pay_new_confirm', 'payment_overage_review'].includes(id)) {
    const draft = b.settlement
    rows.push(financeParagraph('business-settlement-review',
      `${draft.amount} ${draft.currency} · ${draft.date} · ${draft.account} · allocation ${draft.allocation ?? draft.amount}`))
  }
  if (b.settlement?.movementId === 'oak014-overage' && ['payment_overage_review', 'payment_overage_done'].includes(id)) {
    const cash = movementAllocationBalance(session, 'oak014-overage')
    const allocated = id === 'payment_overage_review' ? Number(b.settlement.allocation) * 100 : cash.allocated
    rows.push(financeParagraph('business-overage-readback', `Cash ${money(cash.cash)} · allocated ${money(allocated)}`
      + ` · unallocated ${money(cash.cash - allocated)}`))
  }
  const amount = b.settlement?.recordId === recordId ? Number(b.settlement.amount) * 100 : balance.due
  actions = actions.map(node => {
    const label = String(node.props?.label ?? '')
    return ['button_1769', 'button_3434', 'button_3452', 'button_3454', 'button_2929', 'button_3283'].includes(node.id)
      ? { ...node, props: { ...node.props, label: label.replace(/£[\d,.]+/, money(
        node.id === 'button_3434' ? totals.total : node.id === 'button_3283'
          ? Number(b.settlement?.allocation ?? '0') * 100 : amount, record.currency)) } } : node
  })
  return body(screen, [...rows, ...actions])
}

const projectSuppliers = (screen: MockScreen, id: string, session: FinanceSession): MockScreen | undefined => {
  const b = session.records.business
  const officeReceipt = getReceipt(session, 'office')!
  const office = officeReceipt.values
  const officeAvailable = !['Deleted', 'Duplicate'].includes(officeReceipt.status)
  const officeAmount = receiptMinor(office.total, office.currency)
  if (['suppliers', 'suppliers_page_2', 'supplier_picker'].includes(id)) {
    const query = String(session.fields['supplier_picker:input_1113'] ?? '').toLocaleLowerCase('en-GB')
    const suppliers = Object.values(b.suppliers).filter(item => !item.mergedInto && item.id !== 'office-duplicate'
      && (id !== 'supplier_picker' || item.name.toLocaleLowerCase('en-GB').includes(query)))
    return body(screen, [...controls(screen, session), { id: 'business-suppliers', component: 'section',
      layout: { separators: 'between' }, children: suppliers.map(item => financeRecordRow(
        `${id === 'supplier_picker' ? 'business-pick-supplier-' : 'business-supplier-'}${item.id}`, item.name,
        `${item.category} · ${item.currency}`, item.id === 'power' ? `${money(settlements(session, 'sp224').due)} due`
          : item.id === 'office' ? !officeAvailable ? `${money(-1200)} after credits` : officeAmount === undefined ? '—'
            : currencyCode(office.currency) === 'GBP' ? `${money(officeAmount - 1200)} after credits`
              : `${receiptMoney(office.total, office.currency)} · credit £12.00 GBP` : '',
        id === 'supplier_picker' ? b.pickerOrigin ?? 'receipt_review'
          : item.id === 'power' ? 'supplier_power' : item.id === 'eurotrain' ? 'supplier_eurotrain'
            : item.id === 'cafe' ? 'supplier_cafe' : 'supplier')) }])
  }
  if (['supplier', 'supplier_power', 'supplier_cafe', 'supplier_eurotrain'].includes(id)) {
    const supplierId = supplierRouteId(id, session)
    const record = b.suppliers[supplierId]!
    const rows: MockNode[] = [table('business-supplier-profile', [
      { c0: 'Supplier name', c1: record.name }, { c0: 'Tax number', c1: record.taxNumber },
      { c0: 'Billing email', c1: record.email }, { c0: 'Address', c1: record.address },
      { c0: 'Suggested category', c1: record.category }, { c0: 'Expected currency', c1: record.currency },
      { c0: 'Suggested tax treatment', c1: record.tax },
    ])]
    if (supplierId === 'office' && officeAvailable) rows.push(financeRecordRow('receipt-open:office',
      `${office.supplier} · ${office.reference}`, `${office.date} · ${office.category}`,
      receiptMoney(office.total, office.currency),
      officeReceipt.status === 'Ready' ? 'receipt_ready_linked' : 'receipt_review'))
    if (supplierId === 'office') rows.push(financeRecordRow('business-office-credit',
      'OfficeLab · CN-1082', 'Credit note', '-£12.00', 'credit_note'))
    if (supplierId === 'power') rows.push(financeRecordRow('business-power-bill', 'SP-224', 'Studio Power',
      `${money(settlements(session, 'sp224').due)} due`, 'supplier_bill'))
    const cafe = getReceipt(session, 'harbour')!, eurotrain = getReceipt(session, 'eurotrain')!
    if (supplierId === 'cafe' && cafe.status !== 'Deleted') rows.push(financeRecordRow('receipt-open:harbour',
      cafe.values.reference, cafe.values.supplier, receiptMoney(cafe.values.total, cafe.values.currency), 'receipt_ready'))
    if (supplierId === 'eurotrain' && eurotrain.status !== 'Deleted') rows.push(financeRecordRow('receipt-open:eurotrain',
      eurotrain.values.reference, eurotrain.status, receiptMoney(eurotrain.values.total, eurotrain.values.currency),
      eurotrain.status === 'Ready' ? 'receipt_fx_ready' : 'receipt_fx'))
    return body(screen, [...rows, ...controls(screen, session).filter(node => node.id !== 'button_1104'
      || supplierId === 'office' && !b.suppliers['office-duplicate']?.mergedInto),
    financeButton('business-supplier-defaults', 'Supplier defaults', 'supplier_defaults')])
  }
  if (['supplier_bill', 'supplier_bill_paid', 'supplier_payment', 'power_payment', 'supplier_pay',
    'supplier_pay_confirm', 'supplier_pay_new', 'supplier_pay_new_confirm'].includes(id)) {
    const balance = settlements(session, 'sp224')
    const rows = [financeParagraph('business-supplier-bill', `SP-224 · Studio Power · ${balance.due ? 'Unpaid' : 'Paid'}`),
      table('business-bill-totals', [{ c0: 'Invoice total', c1: money(balance.total) },
        { c0: 'Paid', c1: money(balance.paid) }, { c0: 'Still due', c1: money(balance.due) }], undefined,
      { kind: 'facts', label: 'c0', value: 'c1', numericRows: [0, 1, 2] }),
      ...allocationRows(session, 'sp224')]
    if (b.settlement && id === 'supplier_pay_new_confirm') rows.push(financeParagraph('business-supplier-payment-review',
      `${b.settlement.amount} ${b.settlement.currency} · ${b.settlement.date} · ${b.settlement.account}`))
    if (id === 'supplier_pay') rows.push(...candidateRows(session, 'power-sp224b', 'section_2058', 'supplier_pay_confirm'))
    if (id === 'supplier_pay_confirm') rows.push(...candidateRows(session, 'power-sp224b', 'business-reviewed-sp224b', id))
    if (id === 'supplier_payment' || id === 'power_payment') {
      const item = b.allocations[paymentAllocationId(session, screen.id.replace(/^m_/, ''))]
      const movement = item && financeMovement(session, item.movementId)
      if (item && movement) rows.push(financeParagraph('business-supplier-payment-readback',
        `${item.linked ? 'Allocated' : 'Unallocated'} · ${movement.reference} · ${movement.date} · ${money(item.amount)} · ${item.movementId}`))
    }
    const actions = controls(screen, session).map(node => node.id === 'button_3265' && b.settlement
      ? { ...node, props: { ...node.props, label: `Create and allocate ${money(Number(b.settlement.amount) * 100)}` } } : node)
    return body(screen, [...rows, ...actions])
  }
  if (id === 'payables') {
    const due = String(session.fields['payables:select_2332'] ?? 'All unpaid')
    const balance = settlements(session, 'sp224')
    return body(screen, [...controls(screen, session), ...balance.due && due !== 'Overdue' && due !== 'Due this week'
      ? [financeRecordRow('business-payable-sp224', 'SP-224 · Studio Power', 'Due 2026-11-15', money(balance.due), 'supplier_bill')] : []])
  }
  return undefined
}

export const projectBusinessScreen = (screen: MockScreen, id: string, session: FinanceSession): MockScreen => {
  id = ({ calendar_invoice_payment: 'invoice_payment', calendar_power_payment: 'power_payment',
    tag_studio_power_payment: 'power_payment', calendar_refund: 'refund' } as Record<string, string>)[id] ?? id
  let result = projectSuppliers(screen, id, session) ?? projectInvoices(screen, id, session) ?? screen
  if (id === 'team_switch' && session.records.business.recoveryOrigin) {
    const b = session.records.business
    const origin = b.recoveryOrigin!
    const recordId = invoiceForScreen(origin, session)
    const record = recordId ? invoiceEditorScreens.includes(origin) ? b.invoiceDraft : b.invoices[recordId] : undefined
    result = body(screen, [financeParagraph('business-recovery-record', record
      ? `${record.reference} · ${money(invoiceTotals(record).total, record.currency)}`
      : origin === 'supplier_new' ? b.supplierDraft.name : b.suppliers[supplierRouteId(origin, session)]?.name ?? ''),
    ...controls(screen, session)])
  }
  const headerId = allNodes(screen.content[0]?.children ?? []).find(node => node.component === 'heading')?.id
  result = mapFinanceScreen(result, node => {
    const linked = session.records.business.allocations['office-refund-link']?.linked
    if (linked && id === 'credit_note' && node.id === 'button_523') return { ...node,
      props: { ...node.props, label: 'View linked refund · £12.00' } }
    if (linked && id === 'refund' && node.id === 'button_704') return null
    if (id === 'customer_picker' && node.id === 'section_951'
      && !'oak & co'.includes(String(session.fields['customer_picker:input_945'] ?? '').toLocaleLowerCase('en-GB'))) return null
    // Committed identity drives the shared header without changing its controller.
    if (node.id === headerId && invoiceForScreen(id, session)) return { ...node,
      props: { ...node.props, text: selectInvoice(session, invoiceForScreen(id, session)!).reference } }
    if (id === 'invoice_history' && node.interaction?.some(action => action.targetRoute === 'invoice')) {
      const target = invoiceForScreen(id, session)
      return { ...node, interaction: [{ type: 'navigation', targetRoute: target === 'inv015' ? invoiceHome(session)
        : target === 'inv013' ? 'invoice_overdue' : 'invoice' }] }
    }
    if (node.id === headerId && ['supplier', 'supplier_power', 'supplier_cafe', 'supplier_eurotrain',
      'supplier_defaults'].includes(id)) return { ...node, props: { ...node.props,
      text: session.records.business.suppliers[supplierRouteId(id, session)]?.name } }
    return node
  })
  if (['credit_note', 'refund'].includes(id) && session.records.business.allocations['office-refund-link']?.linked) {
    result = appendFinanceContent(result, [financeParagraph('business-office-refund',
      'OfficeLab · CN-1082 · linked refund £12.00 · Main account · office-refund')])
  }
  if (id === 'transaction') {
    const movementId = session.records.ledger.selectedMovementId
    const links = Object.values(session.records.business.allocations).filter(item => item.movementId === movementId)
    result = appendFinanceContent(result, links.map(item => financeRecordRow(`business-cash-invoice-${item.id}`,
      item.recordId === 'sp224' ? 'SP-224' : item.recordId === 'cn1082' ? 'CN-1082'
        : selectInvoice(session, item.recordId).reference,
      item.linked ? 'Allocated' : 'Unallocated', money(item.amount), item.recordId === 'sp224' ? 'supplier_bill'
        : item.recordId === 'cn1082' ? 'credit_note' : item.recordId === 'inv015' ? invoiceHome(session)
          : item.recordId === 'inv013' ? 'invoice_overdue' : 'invoice')))
  }
  return result
}
