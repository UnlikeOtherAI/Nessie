import { appendFinanceContent, financeField, financeParagraph, financeMoney, mapFinanceScreen,
  type FinanceCommand, type FinanceSession, type FinanceTransition } from './finance-records'
import type { MockNode, MockScreen } from './mock-types'

const fields: Record<string, Record<string, string>> = {
  receipt_review: { select_285: 'type', input_286: 'supplier', input_287: 'reference', input_288: 'date',
    select_289: 'currency', input_291: 'net', input_292: 'tax', input_293: 'total', select_294: 'category', input_295: 'tags' },
  receipt_edit_ready: { select_374: 'type', input_375: 'supplier', input_376: 'reference', input_377: 'date',
    select_378: 'currency', input_380: 'net', input_381: 'tax', input_382: 'total', select_383: 'category', input_384: 'tags' },
}
const saveIds = new Set(['button_301', 'button_302', 'button_4104', 'button_387', 'button_442'])
const officeRoutes = new Set(['receipt_review', 'receipt_ready', 'receipt_ready_linked', 'receipt_ready_unlinked',
  'receipt_edit_ready', 'receipt_source', 'receipt_source_2', 'linked_receipt_source', 'linked_receipt_source_2'])

export const receiptFieldValues = (screen: string, session: FinanceSession): Record<string, string> =>
  Object.fromEntries(Object.entries(fields[screen] ?? {}).map(([id, key]) => [id, session.records.office[key]!]))

export const reduceReceiptRecord = (command: FinanceCommand, transition: FinanceTransition): FinanceTransition => {
  let { session, destination } = transition
  const { nodeId, screen } = command
  if (nodeId && saveIds.has(nodeId)) {
    const source = screen === 'unsaved_receipt' ? 'receipt_review' : screen
    const office = { ...session.records.office }
    for (const [id, key] of Object.entries(fields[source] ?? {})) {
      office[key] = financeField(session, source, id, office[key] ?? '')
    }
    const retained = Object.fromEntries(Object.entries(session.fields)
      .filter(([key]) => !key.startsWith('receipt_review:') && !key.startsWith('receipt_edit_ready:')))
    session = { ...session, fields: retained, savedFields: Object.fromEntries(Object.entries(session.savedFields)
      .filter(([key]) => !key.startsWith('receipt_review:') && !key.startsWith('receipt_edit_ready:'))),
    records: { ...session.records, office }, state: { ...session.state, office_category_saved: true } }
  }
  if (nodeId === 'button_393') session = { ...session,
    state: { ...session.state, office_deleted: true, evidence_linked: false } }
  if (nodeId === 'button_477' || nodeId === 'button_481') session = { ...session, state: {
    ...session.state, office_canonical: financeField(session, 'duplicate_compare', 'select_2386', 'First upload'),
  } }
  if (nodeId === 'button_438' || nodeId === 'button_439') {
    const latest = nodeId === 'button_439'
      || financeField(session, 'receipt_conflict', 'select_437') === 'Latest value: £126.00'
    session = { ...session, records: { ...session.records,
      office: { ...session.records.office, total: latest ? '126.00' : '120.00' } },
    fields: Object.fromEntries(Object.entries(session.fields).filter(([key]) => !key.startsWith('receipt_review:'))) }
  }
  if (nodeId === 'button_342') {
    const line = { description: financeField(session, screen, 'input_336'),
      quantity: financeField(session, screen, 'input_337', '1'), price: financeField(session, screen, 'input_338'),
      tax: financeField(session, screen, 'select_340', 'Standard VAT') }
    if (line.description.trim() && Number(line.quantity) > 0 && line.price.trim() && Number(line.price) >= 0) {
      session = { ...session, records: { ...session.records, receiptLines: [...session.records.receiptLines, line] },
        fields: Object.fromEntries(Object.entries(session.fields).filter(([key]) => !key.startsWith('receipt_line_new:'))) }
    } else destination = screen
  }
  if (['scan_single_review', 'scan_reordered_review'].includes(screen)
    && command.actions.some(action => action.type === 'set_state' && action.value === 'Ready')) {
    session = { ...session, state: { ...session.state, office_ready: true, office_category_saved: true,
      office_capture: screen === 'scan_single_review' ? 'single' : 'reordered' } }
  }
  return { session, destination }
}

export const receiptDestination = (route: string, session: FinanceSession): string => {
  const id = route.replace(/^m_/, '')
  if (session.state.office_deleted && officeRoutes.has(id)) return 'receipt_deleted'
  if (session.state.office_capture && ['receipt_review', 'receipt_ready_linked', 'receipt_ready_unlinked'].includes(id)) {
    return session.state.office_capture === 'single' ? 'scan_single_review' : 'scan_reordered_review'
  }
  if (session.state.office_capture && id === 'receipt_source') {
    return session.state.office_capture === 'single' ? 'scan_single_source' : 'scan_reordered_source'
  }
  return id
}

export const projectReceiptRecord = (screen: MockScreen, id: string, session: FinanceSession): MockScreen => {
  const office = session.records.office
  const emailKept = session.state.office_canonical === 'Email copy'
  let result = mapFinanceScreen(screen, node => {
    const route = node.interaction?.find(action => action.type === 'navigation')?.targetRoute?.replace(/^m_/, '')
    if (session.state.office_deleted && route && officeRoutes.has(route) && node.component === 'section') return null
    if (session.state.office_capture && route === 'receipt_processing' && node.component === 'section') return null
    let props = node.props
    if (id === 'duplicate_confirm' && emailKept && node.component === 'heading') props = { ...props, text: 'Keep the email copy?' }
    if (emailKept && id === 'receipt_duplicate' && node.component === 'heading') props = { ...props, text: 'OfficeLab · first upload' }
    if (emailKept && node.id === 'paragraph_490') props = { ...props,
      text: 'You chose Email copy as the document to keep. The first upload is excluded from spending totals.' }
    if (emailKept && node.id === 'paragraph_4272') props = { ...props,
      text: 'OfficeLab · email copy kept; first upload marked Duplicate and excluded. No financial transaction deleted.' }
    if (emailKept && node.id === 'text_4286') props = { ...props, text: 'Retained alternate · email copy kept' }
    if (emailKept && id === 'duplicate_confirm' && node.component === 'paragraph') props = { ...props,
      text: 'Keep Email copy as the receipt. Retain the first upload as an alternate and exclude it from spending totals.' }
    if (id === 'receipts' && typeof props?.text === 'string') {
      if (['text_4105', 'text_4111', 'text_4118', 'text_4124'].includes(node.id)) {
        props = { ...props, text: `${office.supplier} · ${office.reference}` }
      }
      if (['text_4106', 'text_4112', 'text_4119', 'text_4125'].includes(node.id)) {
        props = { ...props, text: `${office.date} · ${office.category} · compare source` }
      }
      if (['text_4108', 'text_4114', 'text_4121', 'text_4127'].includes(node.id)) props = { ...props,
        text: `${financeMoney(office.total!)} · ${session.state.office_ready ? 'Ready' : 'Needs review'}` }
    }
    if (emailKept && ['button_4275', 'button_4276', 'button_4277'].includes(node.id)) return { ...node, props,
      interaction: [{ type: 'navigation',
        targetRoute: session.state.office_email_is_ready ? 'office_email_ready' : 'office_email_review' }] }
    return props === node.props ? node : { ...node, props }
  })
  if (id === 'receipt_lines' && session.records.receiptLines.length) result = appendFinanceContent(result,
    session.records.receiptLines.map((line, index) => financeParagraph(`receipt-added-line-${index}`,
      `${line.description} · ${line.quantity} × ${financeMoney(line.price)} · ${line.tax}`)))
  return result
}

export const receiptSourceImage = (screen: MockScreen): MockNode | undefined => {
  const visit = (nodes: MockNode[]): MockNode | undefined => {
    for (const node of nodes) {
      if (node.component === 'image') return node
      const image = visit(node.children ?? [])
      if (image) return image
    }
    return undefined
  }
  return visit(screen.content)
}
