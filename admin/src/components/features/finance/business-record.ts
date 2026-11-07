import { appendFinanceContent, financeField, financeMoney, financeParagraph, mapFinanceScreen,
  type FinanceCommand, type FinanceSession, type FinanceTransition } from './finance-records'
import { additionalLedgerMovement } from './ledger-record'
import type { MockScreen } from './mock-types'

export const invoiceAllocation = (session: FinanceSession): { paid: number; remaining: number } => {
  const paid = (session.state.invoice_original_unlinked ? 0 : 450)
    + (session.state.invoice_014_standard_paid || session.state.invoice_014_overage ? 750 : 0)
  return { paid, remaining: 1200 - paid }
}

export const reduceBusinessRecord = (command: FinanceCommand, transition: FinanceTransition): FinanceTransition => {
  let { session, destination } = transition
  const { nodeId, screen } = command
  if (nodeId === 'button_2929' || nodeId === 'button_3276') {
    session = additionalLedgerMovement({ ...session, state: { ...session.state, invoice_013_paid: true } }, {
      id: 'oak013', payee: 'Oak & Co', reference: 'INV-013', date: '2026-11-04',
      account: 'Main account', currency: 'GBP', amount: '300.00', category: 'Client income',
    })
  }
  if (nodeId === 'button_3159') session = { ...session, state: { ...session.state,
    invoice_015_sent: true, invoice_015_status: 'issued', invoice_015_view: 'standard_issued',
    invoice_015_summary: 'Issued · sent to accounts@oak.example · £600.00 outstanding',
  } }
  if (nodeId === 'button_704') session = { ...session, state: { ...session.state, supplier_refund_linked: true } }
  if (command.actions.some(action => action.type === 'set_state'
    && action.stateKey === 'supplier_224_paid' && action.value === true)) {
    session = additionalLedgerMovement({ ...session, state: { ...session.state, supplier_additional_paid: true } }, {
      id: 'power-sp224b', payee: 'Studio Power', reference: 'SP224B', date: '2026-11-04',
      account: 'Main account', currency: 'GBP', amount: '-140.00', category: 'Utilities',
    })
  }
  if (nodeId === 'finance-delete-draft-confirm') session = { ...session, state: { ...session.state, draft_deleted: true } }
  if (nodeId === 'finance-discard-invoice') {
    const prefix = `${screen}:`
    session = { ...session, fields: { ...Object.fromEntries(Object.entries(session.fields)
      .filter(([key]) => !key.startsWith(prefix))), ...Object.fromEntries(Object.entries(session.savedFields)
      .filter(([key]) => key.startsWith(prefix))) } }
  }
  const savesDraft = command.actions.some(action => action.type === 'set_state'
    && action.stateKey === 'invoice_015_status' && action.value === 'draft')
  if (savesDraft) {
    session = { ...session, state: { ...session.state, draft_deleted: false }, records: { ...session.records,
      invoiceNotes: financeField(session, screen, 'finance-invoice-notes', session.records.invoiceNotes) },
    savedFields: { ...session.savedFields, ...Object.fromEntries(Object.entries(session.fields)
      .filter(([key]) => key.startsWith(`${screen}:`))) } }
  }
  if (['finance-unlink-invoice-payment', 'finance-relink-invoice-payment'].includes(nodeId ?? '')) {
    session = { ...session, state: { ...session.state,
      invoice_original_unlinked: nodeId === 'finance-unlink-invoice-payment' } }
    const allocation = invoiceAllocation(session)
    session = { ...session, state: { ...session.state, invoice_014_paid: allocation.remaining === 0,
      invoice_014_summary: `${allocation.remaining ? 'Partially paid' : 'Paid'} · ${financeMoney(allocation.remaining)} remaining` } }
  }
  if (['finance-unlink-supplier-payment', 'finance-relink-supplier-payment'].includes(nodeId ?? '')) {
    const unlinked = nodeId === 'finance-unlink-supplier-payment'
    session = { ...session, state: { ...session.state, supplier_original_unlinked: unlinked,
      supplier_224_paid: !unlinked && Boolean(session.state.supplier_additional_paid) } }
  }
  return { session, destination }
}

export const businessDestination = (route: string, session: FinanceSession): string => {
  if (route === 'invoice_overdue' && session.state.invoice_013_paid) return 'invoice_013_paid'
  if (route === 'invoice_draft') {
    if (session.state.draft_deleted) return 'invoices'
    if (session.state.invoice_015_status !== 'draft') return 'invoice_015_current'
  }
  return route
}

export const projectBusinessRecord = (screen: MockScreen, id: string, session: FinanceSession): MockScreen => {
  const allocation = invoiceAllocation(session)
  let result = mapFinanceScreen(screen, node => {
    const route = node.interaction?.find(action => action.type === 'navigation')?.targetRoute?.replace(/^m_/, '')
    if (session.state.draft_deleted && ['invoices', 'clients_customer'].includes(id)
      && node.component === 'section' && ['invoice_draft', 'invoice_015_current'].includes(route ?? '')) return null
    if (id === 'clients_customer') {
      const text: Record<string, string> = { text_1606: `${financeMoney(allocation.remaining)} outstanding`,
        text_2785: String(session.state.invoice_015_summary),
        ...session.state.invoice_013_paid ? { text_2779: 'Paid · Main account', text_2781: '£0.00 remaining' } : {} }
      if (text[node.id]) return { ...node, props: { ...node.props, text: text[node.id] } }
    }
    if (session.state.invoice_013_paid && ['invoices', 'invoices_page_2'].includes(id)
      && node.component === 'section' && route === 'invoice_overdue') {
      return mapFinanceScreen({ id, content: [node], context: [], overlays: [] }, child => ({ ...child,
        props: { ...child.props, ...child.props?.text === 'Overdue · due 30 Oct' ? { text: 'Paid' } : {},
          ...child.props?.text === '£300.00 remaining' ? { text: '£0.00 remaining' } : {} },
      })).content[0]!
    }
    if (id === 'credit_note' && session.state.supplier_refund_linked && node.id === 'button_523') return {
      ...node, props: { ...node.props, label: 'View linked refund · £12.00' },
      interaction: [{ type: 'navigation', targetRoute: 'refund' }],
    }
    if (id === 'refund' && session.state.supplier_refund_linked && node.id === 'button_704') return null
    if (session.state.invoice_original_unlinked && id === 'invoice_payment') {
      const text: Record<string, string> = { text_1006: 'INV-014 · allocation removed',
        text_1007: `${financeMoney(allocation.remaining)} remaining · bank entry retained`, text_1009: 'Unallocated',
        paragraph_1012: 'The £450.00 incoming bank transaction remains in Main account. Its invoice allocation was removed.' }
      if (text[node.id]) return { ...node, props: { ...node.props, text: text[node.id] } }
    }
    if (id === 'invoice' && session.state.invoice_original_unlinked) {
      if (node.id === 'stat_980') return { ...node, props: { ...node.props, value: financeMoney(allocation.paid) } }
      if (node.id === 'stat_981') return { ...node, props: { ...node.props, value: financeMoney(allocation.remaining) } }
      if (node.component === 'section' && route === 'invoice_payment') return null
      if (node.id === 'badge_978') return { ...node, props: { ...node.props, text: allocation.paid ? 'Partially paid' : 'Unpaid' } }
    }
    if (id === 'supplier_bill' && session.state.supplier_original_unlinked && node.id === 'table_2030') {
      const paid = session.state.supplier_additional_paid ? 140 : 0
      return { ...node, props: { ...node.props, rows: [{ c0: 'Invoice total', c1: '240.00' },
        { c0: 'Paid', c1: paid.toFixed(2) }, { c0: 'Still due', c1: (240 - paid).toFixed(2) }] } }
    }
    return node
  })
  if (['credit_note', 'refund'].includes(id) && session.state.supplier_refund_linked) result = appendFinanceContent(result,
    [financeParagraph('linked-supplier-refund', 'Linked: OfficeLab refund · Main account · +£12.00 · original OL-1082. '
      + 'The existing refund is retained once; no new bank entry was created.')])
  if (session.records.invoiceNotes && ['invoice_preview', 'invoice_issued_preview', 'invoice_draft',
    'invoice_design_draft_pdf', 'invoice_design_issued_pdf', 'invoice_remainder_draft_pdf',
    'invoice_remainder_issued_pdf'].includes(id)) result = appendFinanceContent(result,
    [financeParagraph('invoice-notes', session.records.invoiceNotes)])
  return result
}
