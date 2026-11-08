import { financeField, financeMoney, type FinanceCommand, type FinanceSession,
  type FinanceTransition } from './finance-records'
import { invoiceStatus, invoiceTotals, settlements, updateBusiness } from './business-model'
import { invoiceEditorScreens, invoiceFieldValues, invoiceHome, invoiceVariant,
  reduceInvoiceEditor, setInvoiceField } from './invoice-editor'
import { invoiceForScreen } from './business-projection'
import { reduceInvoiceLifecycle } from './invoice-lifecycle'
import { reduceBusinessSettlement, settlementFieldValues } from './business-settlement'
import { reduceSupplierRecord, setSupplierField, supplierFieldValues } from './supplier-record'
import { selectLedgerMovement } from './ledger-model'

export { selectInvoice, selectSupplier, settlements, invoiceTotals } from './business-model'
export { projectBusinessScreen as projectBusinessRecord } from './business-projection'

/** Compatibility projection for consumers; minor-unit selectors are the domain contract. */
export const invoiceAllocation = (session: FinanceSession): { paid: number; remaining: number } => {
  const balance = settlements(session, 'inv014')
  return { paid: balance.paid / 100, remaining: balance.due / 100 }
}
export const businessFieldValues = (screen: string, session: FinanceSession): Record<string, string> => ({
  ...invoiceFieldValues(screen, session), ...supplierFieldValues(screen, session),
  ...settlementFieldValues(screen, session),
  ...screen === 'agent_send' ? { input_1715: `Please find invoice ${session.records.business.invoices.inv015.reference}`
    + ` attached, due ${session.records.business.invoices.inv015.due}.` } : {},
  ...screen === 'invoice_credit' ? { input_1023: ((invoiceTotals(session.records.business.invoices.inv014).total
    - session.records.business.invoices.inv014.credit) / 100).toFixed(2) } : {},
})
export const setBusinessField = (session: FinanceSession, screen: string, id: string,
  value: string): FinanceSession | undefined =>
  setInvoiceField(session, screen, id, value) ?? setSupplierField(session, screen, id, value)

/** Authored state bindings are read-only projections, never an alternate record authority. */
const publishBusinessState = (session: FinanceSession): FinanceSession => {
  const b = session.records.business
  const balance = settlements(session, 'inv014')
  const record = b.invoices.inv015
  const status = invoiceStatus(session, record).toLocaleLowerCase('en-GB')
  return { ...session, state: { ...session.state,
    invoice_014_paid: balance.due === 0, invoice_014_credited: balance.credit > 0,
    invoice_014_refunded: balance.refunded > 0 && balance.refundable === 0,
    invoice_014_credit_kind: balance.paid >= balance.total ? 'full' : 'partial',
    paid_credit_recorded: balance.credit > 0 && balance.paid >= balance.total,
    invoice_014_summary: `${invoiceStatus(session, b.invoices.inv014)} · `
      + `${financeMoney(balance.due / 100)} remaining · ${financeMoney(balance.refundable / 100)} refundable`,
    invoice_014_standard_paid: balance.due === 0 && !b.allocations['allocation-oak014-overage']?.linked,
    invoice_014_overage: Boolean(b.allocations['allocation-oak014-overage']?.linked),
    invoice_013_paid: settlements(session, 'inv013').due === 0,
    invoice_015_status: status, invoice_015_variant: invoiceVariant(record),
    invoice_015_view: `${invoiceVariant(record)}_${status}`, draft_deleted: record.deleted,
    invoice_015_sent: Boolean(b.deliveries['inv015-send']),
    invoice_015_summary: `${invoiceStatus(session, record)} · ${financeMoney(settlements(session, 'inv015').due / 100, record.currency)} outstanding`,
    invoice_original_unlinked: !b.allocations['inv014-original']?.linked
      || b.allocations['inv014-original']?.recordId !== 'inv014',
    supplier_original_unlinked: !b.allocations['sp224-original']?.linked,
    supplier_224_paid: settlements(session, 'sp224').due === 0,
    supplier_additional_paid: Object.values(b.allocations).some(item => item.recordId === 'sp224'
      && item.id !== 'sp224-original' && item.linked),
    supplier_refund_linked: Boolean(b.allocations['office-refund-link']?.linked),
  } }
}

export const reduceBusinessRecord = (command: FinanceCommand, transition: FinanceTransition,
  previous?: FinanceSession): FinanceTransition => {
  let result = transition
  const { nodeId, screen } = command
  const selected = nodeId?.startsWith('business-allocation-') ? nodeId.slice('business-allocation-'.length)
    : ['invoice_payment', 'calendar_invoice_payment'].includes(transition.destination ?? '')
      && !['invoice_payment', 'calendar_invoice_payment'].includes(screen) ? 'inv014-original'
      : ['supplier_payment', 'power_payment', 'calendar_power_payment', 'tag_studio_power_payment'].includes(transition.destination ?? '')
        && !['supplier_payment', 'power_payment', 'calendar_power_payment', 'tag_studio_power_payment'].includes(screen)
        ? 'sp224-original' : undefined
  if (selected) result.session = updateBusiness(result.session, { selectedAllocation: selected })
  if (nodeId?.startsWith('business-history-')) {
    const id = nodeId.slice('business-history-'.length)
    if (Object.hasOwn(result.session.records.business.invoices, id)) result.session = updateBusiness(result.session,
      { historyInvoiceId: id as 'inv012' | 'inv013' | 'inv014' | 'inv015' })
  } else if (result.destination === 'invoice_history') result.session = updateBusiness(result.session,
    { historyInvoiceId: 'inv014' })
  if (nodeId === 'business-payment-cash') {
    const b = result.session.records.business
    const allocation = b.allocations[b.selectedAllocation ?? 'inv014-original']
    if (allocation) result.session = selectLedgerMovement(result.session, allocation.movementId,
      { kind: 'allocation', id: allocation.id, returnRoute: screen })
  }
  for (const reduce of [reduceInvoiceEditor, reduceInvoiceLifecycle, reduceBusinessSettlement, reduceSupplierRecord]) {
    result = reduce(command, result)
  }
  if (command.businessListRoute && result.destination && !['invoices', 'invoices_page_2'].includes(result.destination)) {
    result.session = updateBusiness(result.session, { returnRoute: command.businessListRoute })
  }
  if (result.destination === 'invoices' && !['invoices', 'invoices_page_2'].includes(screen)
    && result.session.records.business.returnRoute) result.destination = result.session.records.business.returnRoute
  if (result.destination === 'team_switch') {
    result.session = updateBusiness(result.session, { recoveryOrigin: invoiceForScreen(screen)
      || screen.startsWith('supplier') ? screen : undefined })
  }
  const origin = result.session.records.business.recoveryOrigin
  if (screen === 'team_switch' && origin && ['button_8439', 'button_1746', 'button_1747', 'button_2412'].includes(nodeId ?? '')) {
    if (previous) result.session = { ...result.session, fields: previous.fields }
    if (nodeId === 'button_1747' && invoiceEditorScreens.includes(origin)) {
      result.session = reduceInvoiceEditor({ screen: origin, nodeId: 'finance-discard-invoice', actions: [] }, result).session
    }
    if (nodeId === 'button_2412' && invoiceEditorScreens.includes(origin)) {
      result = reduceInvoiceEditor({ screen: origin, nodeId: 'button_942', actions: [] }, result)
    }
    if (nodeId === 'button_2412' && origin === 'supplier_new') {
      result = reduceSupplierRecord({ screen: origin, nodeId: 'button_1110', actions: [] }, result)
    }
    if (nodeId === 'button_1747' && origin === 'supplier_new') {
      result.session = reduceSupplierRecord({ screen: origin, nodeId: 'button_1111',
        actions: [{ type: 'navigation', targetRoute: 'suppliers' }] }, result).session
    }
    if (['button_8439', 'button_1746'].includes(nodeId ?? '') || result.session.records.business.error) {
      result.destination = origin
    }
  }
  if (nodeId === 'button_943') result.session = updateBusiness(result.session,
    { preview: structuredClone(result.session.records.business.invoiceDraft) })
  if (result.destination === 'invoice_filters' || screen === 'invoice_filters' && nodeId !== 'button_926') {
    const filter = result.session.records.business.filter
    result.session = { ...result.session, fields: { ...result.session.fields,
      'invoice_filters:select_923': filter.status, 'invoice_filters:select_925': filter.currency } }
  }
  if (nodeId === 'button_926') result.session = updateBusiness(result.session, { filter: {
    status: financeField(result.session, screen, 'select_923', 'All'),
    currency: financeField(result.session, screen, 'select_925', 'All'),
  } })
  if (nodeId === 'button_927') {
    result.session = updateBusiness(result.session, { filter: { status: 'All', currency: 'All' } })
    result.session = { ...result.session, fields: { ...result.session.fields,
      'invoice_filters:select_923': 'All', 'invoice_filters:select_925': 'All' } }
  }
  if (['button_2282', 'button_2290'].includes(nodeId ?? '')) result.session = { ...result.session,
    state: { ...result.session.state, [`finance_search_${nodeId === 'button_2282' ? 'invoices' : 'suppliers'}`]: '' } }
  result.session = publishBusinessState(result.session)
  return result
}

export const businessDestination = (route: string, session: FinanceSession): string => {
  const completed: Record<string, [string, string]> = {
    payment_link_confirm: ['allocation-oak014-existing', 'invoice'],
    payment_link_013: ['allocation-oak013-existing', 'invoice_013_paid'],
    supplier_pay_confirm: ['allocation-power-sp224b', 'supplier_bill'],
    customer_refund_existing: ['allocation-oak-refund450', 'invoice'],
    paid_refund_link: ['allocation-oak-refund1200', 'invoice'],
  }
  const linked = completed[route]
  const target = route === 'payment_link_013' ? 'inv013' : route === 'supplier_pay_confirm' ? 'sp224' : 'inv014'
  const balance = settlements(session, target)
  if (linked && (route.includes('refund') ? balance.refundable === 0 : balance.due === 0)) return linked[1]
  if (route === 'invoices_no_matches') return 'invoices'
  if (route === 'suppliers_no_matches') return 'suppliers'
  if (route === 'invoice_overdue' && settlements(session, 'inv013').due === 0) return 'invoice_013_paid'
  if (route === 'supplier_bill_paid') return 'supplier_bill'
  if (['invoice_paid', 'invoice_credited', 'paid_invoice_credited'].includes(route)) return 'invoice'
  if (route === 'invoice_015_current' || route === 'invoice_design_current' || route === 'invoice_remainder_current') return invoiceHome(session)
  const canonical = invoiceHome(session)
  const b = session.records.business
  if (b.invoices.inv015.deleted && invoiceForScreen(route, session) === 'inv015') {
    if (b.invoiceDraft.deleted || !invoiceEditorScreens.includes(route)
      && !(route === 'invoice_preview' && b.preview && !b.preview.deleted)) return 'invoices'
    return route
  }
  if (['invoice_draft', 'invoice_multiline_draft', 'invoice_design_draft', 'invoice_remainder_draft',
    'invoice_issued', 'invoice_design_issued', 'invoice_remainder_issued', 'invoice_015_paid',
    'invoice_design_paid', 'invoice_remainder_paid', 'invoice_015_cancelled'].includes(route)) return canonical
  if (['invoice_issue', 'invoice_design_issue', 'invoice_remainder_issue', 'invoice_015_cancel',
    'invoice_new', 'invoice_lines', 'invoice_design_edit', 'invoice_remainder_edit'].includes(route)) {
    const record = session.records.business.invoices.inv015
    if (record.deleted || record.status !== 'draft' && route !== 'invoice_015_cancel'
      || route === 'invoice_015_cancel' && settlements(session, 'inv015').paid > 0) return canonical
  }
  return route
}
