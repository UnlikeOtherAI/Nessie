import { appendFinanceContent, financeButton, financeParagraph, financeRecordRow, mapFinanceScreen,
  type FinanceSession } from './finance-records'
import { financeRecordNodes, replaceFinanceRecords } from './finance-collections'
import { receiptDraftValues, receiptFields, receiptForScreen } from './receipt-editor'
import { receiptLineValues } from './receipt-lines'
import { currencyCode, currencyPrecision, receiptLineTotals, receiptMoney, receiptSourceAvailable,
  type ReceiptRecord } from './receipt-model'
import { receiptHome } from './receipt-record'
import type { MockNode, MockScreen } from './mock-types'
import { selectedReceiptIds } from './receipt-collections'
import { presentReceiptReview } from './receipt-review-presentation'

const knownRows = new Set(['receipt_review', 'receipt_ready', 'receipt_ready_linked', 'receipt_ready_unlinked',
  'receipt_fx', 'receipt_fx_ready', 'duplicate_compare', 'receipt_duplicate', 'office_email_review', 'office_email_ready',
  'receipt_processing', 'receipt_failed', 'damaged_processing', 'damaged_review', 'damaged_ready',
  'locked_review', 'locked_ready', 'locked_manual_review', 'locked_manual_ready', 'internet_review', 'internet_ready'])
const route = (node: MockNode) => node.interaction?.find(action => action.type === 'navigation')?.targetRoute?.replace(/^m_/, '')
const bulkIdentities: Record<string, string> = { checkbox_543: 'office', checkbox_544: 'harbour', checkbox_545: 'eurotrain' }
const title = (receipt: ReceiptRecord) => `${receipt.values.supplier} · ${receipt.values.reference}`
const summary = (receipt: ReceiptRecord) => `${receipt.values.date} · ${receipt.values.category} · ${receipt.status}`
const amount = (receipt: ReceiptRecord) => `${receiptMoney(receipt.values.total, receipt.values.currency)} ${currencyCode(receipt.values.currency)}`
const row = (receipt: ReceiptRecord, session: FinanceSession): MockNode => ({
  ...financeRecordRow(`receipt-open:${receipt.id}`, `${title(receipt)}`
    + (receipt.id === 'office-email' ? ' · email copy' : receipt.id === 'office' ? ' · first upload' : ''),
  summary(receipt), amount(receipt), receiptHome(receipt.id, session)),
  interaction: [{ type: 'navigation', targetRoute: receiptHome(receipt.id, session) }],
})
const translatedButton = (id: string, key: string, destination: string): MockNode => ({
  ...financeButton(id, key, destination), props: { labelKey: `receipts.${key}`, label: key, variant: 'secondary' },
})
export const receiptSourceScreenId = (id: string, session: FinanceSession): string => {
  if (id.startsWith('evidence_view') && receiptForScreen(id, session).id === 'harbour' && !id.includes('_2')) {
    return 'harbour_source'
  }
  if (!['receipt_source', 'linked_receipt_source'].includes(id)) return id
  const receipt = receiptForScreen(id, session), source = receipt.sources.find(item => item.id === receipt.sourceId)
  if (!source?.id.startsWith('office-capture-')) return id
  return source.pages.length === 1 ? 'scan_single_source' : source.pages[0] === 'items'
    ? 'scan_reordered_source' : id
}

export const projectReceiptRecord = (source: MockScreen, id: string, session: FinanceSession): MockScreen => {
  const domain = session.records.receipts, receipt = receiptForScreen(id, session), values = receipt.values
  const draft = receiptDraftValues(id, session), errors = domain.drafts[receipt.id]?.errors ?? {}
  const lineEditor = domain.lineEditors[receipt.id]
  const reviewPage = ['receipt_review', 'receipt_edit_ready', 'linked_receipt_edit', 'receipt_manual'].includes(id)
  const detail = ['receipt_ready_linked', 'receipt_ready_unlinked', 'receipt_saved', 'receipt_fx_ready',
    'receipt_jpy_ready', 'receipt_kwd_ready', 'internet_ready', 'damaged_saved', 'damaged_review', 'damaged_ready',
    'locked_manual_review', 'locked_manual_ready', 'locked_ready', 'office_email_review', 'office_email_ready'].includes(id)
  const duplicateLabel = domain.duplicate.canonicalId === 'office-email' ? 'Email copy' : 'First upload'
  const stagedLabel = (domain.decisionDraft?.canonicalId ?? domain.duplicate.canonicalId) === 'office-email'
    ? 'Email copy' : 'First upload'
  const conflictResolved = domain.conflicts.office?.status === 'resolved'
  const sourceAvailable = receiptSourceAvailable(session, receipt.id)
  let result = mapFinanceScreen(source, node => {
    const target = route(node)
    if (node.id === 'section_3400' && domain.byId.office!.status === 'Deleted') return null
    if (id === 'duplicate_compare' && (node.id === 'image_468' && domain.byId.office!.status === 'Deleted'
      || node.id === 'image_472' && domain.byId['office-email']!.status === 'Deleted')) return null
    if (node.pane) return node
    const field = receiptFields[id]?.[node.id]
    if (field) return { ...node, props: { ...node.props, value: draft[field],
      ...(node.component === 'select' ? { options: [...new Set([...node.props?.options as string[], draft[field]])] } : {}),
      errorKey: errors[field] ? `receipts.validation.${errors[field]}` : undefined } }
    if (domain.errors[node.id]) return { ...node, props: { ...node.props,
      errorKey: `receipts.validation.${domain.errors[node.id]}` } }
    if (node.id === 'select_2386') return { ...node, props: { ...node.props,
      value: session.fields['duplicate_compare:select_2386'] ?? (domain.decisionDraft ? stagedLabel : duplicateLabel) } }
    if (node.id === 'select_437') return { ...node, props: { ...node.props,
      errorKey: domain.errors.select_437 ? 'receipts.validation.choice' : undefined } }
    if (node.id === 'alert_555' && domain.bulkResult) return { ...node, props: { ...node.props,
      text: `${domain.bulkResult.updated.length} receipts updated to ${domain.bulkResult.category}. `
        + `${domain.bulkResult.unchanged.length} unchanged.` } }
    if (node.id === 'button_556' && !domain.bulkResult?.unchanged.length) return null
    if (node.id === 'button_546') return { ...node, props: { ...node.props,
      label: `Ask agent about these ${selectedReceiptIds(session).length}` } }
    if (node.id === 'paragraph_550' || node.id === 'paragraph_542') return { ...node, props: { ...node.props,
      text: `${selectedReceiptIds(session).length} receipts selected. Only these receipts will change.` } }
    if (id === 'receipt_filtered' && node.component === 'heading') return { ...node,
      props: { ...node.props, text: 'Receipts' } }
    if (node.id === 'paragraph_141') return null
    if (node.id === 'paragraph_76' && domain.filter) return { ...node, props: { ...node.props,
      text: Object.values(domain.filter).filter(Boolean).join(' · ') } }
    const bulkId = bulkIdentities[node.id]
    if (bulkId) return { ...node, props: { ...node.props,
      label: `${title(domain.byId[bulkId]!)} · ${amount(domain.byId[bulkId]!)}` } }
    if (node.component === 'section' && target && knownRows.has(target)
      && !['receipts', 'receipts_page_2', 'ready_queue', 'review_queue', 'receipt_filtered'].includes(id)) {
      if (id === 'problems' && target === 'receipt_conflict' && conflictResolved) return null
      if (['transaction_evidence_pick', 'new_transaction_evidence_pick'].includes(id)
        && domain.byId.office!.status === 'Deleted') return null
    }
    if (target === 'receipt_conflict' && (conflictResolved || domain.byId.office!.status === 'Deleted')) return null
    if (target === 'receipt_conflict' && node.component === 'section') return { ...node, id: 'receipt-target:office' }
    if (node.id === 'button_4170' && domain.byId.office!.status === 'Deleted') return null
    if (node.component === 'heading' && (detail || reviewPage
      || ['receipt_history', 'receipt_lines', 'receipt_line_new'].includes(id))) {
      return { ...node, props: { ...node.props, text: id === 'receipt_manual' ? 'Enter receipt details' : title(receipt) } }
    }
    if (detail && node.component === 'badge') return { ...node, stateBindings: undefined,
      props: { ...node.props, text: receipt.status } }
    if (detail && node.component === 'button' && node.props?.label === 'Back') return { ...node,
      interaction: [{ type: 'navigation', targetRoute: 'receipts' }] }
    if (receipt.status === 'Ready' && node.component === 'button' && node.props?.label !== 'Back'
      && ['damaged_review', 'locked_review', 'locked_manual_review'].includes(target ?? '') && detail) return { ...node,
      props: { ...node.props, label: 'Edit receipt' },
      interaction: [{ type: 'navigation', targetRoute: 'receipt_edit_ready' }] }
    if (node.id === 'paragraph_1795') return { ...node, props: { ...node.props,
      text: `Receipt ${amount(receipt)}. Linked transaction −£120.00 GBP. Evidence linking does not change either amount.` } }
    if (['paragraph_2511', 'paragraph_2513', 'paragraph_2521'].includes(node.id) && receipt.delivery) return {
      ...node, props: { ...node.props, ...receipt.delivery.localOnly ? { textKey: 'agentTasks.xeroRecorded' } : {},
        text: `Xero: ${receipt.delivery.status} · ${receipt.delivery.id}`
        + ` · ${receipt.delivery.values.total} ${currencyCode(receipt.delivery.values.currency)}`
        + ` · reviewed version ${receipt.delivery.sourceRevision}` },
    }
    if (['button_2512', 'button_2514', 'button_2517'].includes(node.id) && receipt.delivery) return {
      ...node, props: { ...node.props, label: 'Check existing outcome' },
    }
    if (node.id === 'paragraph_2515') return { ...node, props: { ...node.props,
      text: `${title(receipt)} · ${amount(receipt)} · ${values.category} · reviewed version ${receipt.revision}` } }
    if (node.id === 'table_2413' || node.id === 'table_2414') return { ...node, props: { ...node.props, rows: [
      { c0: 'Type', c1: values.type }, { c0: 'Supplier / reference', c1: title(receipt) },
      { c0: 'Date', c1: values.date }, { c0: 'Category', c1: values.category },
      { c0: 'Net / tax / total', c1: `${receiptMoney(values.net, values.currency)} / `
        + `${receiptMoney(values.tax, values.currency)} / ${amount(receipt)}` },
      { c0: 'Tags', c1: values.tags }, { c0: 'Reason for manual entry', c1: values.reason },
    ] } }
    if (['paragraph_350', 'paragraph_1788', 'paragraph_1999', 'paragraph_2020', 'paragraph_2010',
      'paragraph_2986', 'paragraph_2990', 'paragraph_2994', 'paragraph_3017', 'paragraph_3073', 'paragraph_3078',
      'paragraph_4304', 'paragraph_4312', 'paragraph_2383'].includes(node.id)) return { ...node, props: { ...node.props,
      text: `${title(receipt)} · ${amount(receipt)} · ${values.date} · ${values.category} · ${receipt.status}`
        + `${values.due ? ` · due ${values.due}` : ''} · ${receipt.movementId ? 'Transaction linked' : 'No transaction linked'}`
        + (receipt.id === 'locked' && receipt.reviewMethod === 'manual'
          && !receipt.sources.some(source => source.id === receipt.sourceId && source.origin === 'picked')
          ? ' · Locked_invoice.pdf remains encrypted; reviewed against paper.' : ''),
    } }
    if (id === 'receipt_saved' && node.component === 'paragraph') return { ...node, props: { ...node.props,
      text: `${title(receipt)} · ${amount(receipt)} · ${receipt.status}. Saved values are available in Receipts.` } }
    if (node.id === 'paragraph_4103') return { ...node, props: { ...node.props,
      text: `${values.category} · ${receipt.status}` } }
    if (id === 'receipt_history' && node.component === 'badge') return { ...node, stateBindings: undefined,
      props: { ...node.props, text: `${receipt.status} · ${values.category}` } }
    if (node.id === 'list_456') return { ...node, props: { ...node.props, items: receipt.history } }
    if (node.id === 'paragraph_526') return { ...node, props: { ...node.props, text: `${title(receipt)} · ${amount(receipt)}` } }
    if (node.id === 'table_537') return { ...node, props: { ...node.props, rows: [
      { c0: title(receipt), c1: 'OfficeLab · Main account' },
      { c0: amount(receipt), c1: '−£120.00 GBP · 2026-11-02' },
    ] } }
    if (id === 'duplicate_confirm' && node.component === 'heading') return { ...node,
      props: { ...node.props, text: `Keep ${stagedLabel === 'Email copy' ? 'the email copy' : 'the first upload'}?` } }
    if (id === 'duplicate_confirm' && node.id === 'paragraph_480') return { ...node, props: { ...node.props,
      text: `Keep ${stagedLabel}. Retain the other original as an alternate. No financial transaction is deleted.` } }
    if (id === 'receipt_duplicate' && node.component === 'heading') return { ...node, props: { ...node.props,
      text: `OfficeLab · ${duplicateLabel === 'Email copy' ? 'first upload' : 'email copy'}` } }
    if (node.id === 'paragraph_490' || node.id === 'paragraph_4272') return { ...node, props: { ...node.props,
      text: `${duplicateLabel} kept. The other document is retained as Duplicate. No cash transaction deleted.` } }
    if (node.id === 'paragraph_4273') return { ...node, props: { ...node.props,
      text: `Kept both documents separately. Reason: ${domain.duplicate.reason}` } }
    if (['button_4275', 'button_4276', 'button_4277'].includes(node.id)) return { ...node,
      visibility: node.id === 'button_4275' ? undefined
        : { condition: { type: 'state_equals', key: 'never', equals: true } },
      interaction: [{ type: 'set_state', stateKey: 'finance_receipt_canonical', value: true },
        { type: 'navigation', targetRoute: receiptHome(domain.duplicate.canonicalId, session) }] }
    if (id === 'receipt_lines' && Object.hasOwn(receiptLineValues(id, session), node.id)) return { ...node, props: {
      ...node.props, value: receiptLineValues(id, session)[node.id], errorKey: lineEditor?.errors[node.id]
        ? `receipts.validation.${lineEditor.errors[node.id]}` : undefined,
    } }
    if (id === 'receipt_line_new' && ['input_336', 'input_337', 'input_338', 'select_340'].includes(node.id)) return {
      ...node, props: { ...node.props, value: receiptLineValues(id, session)[node.id],
        errorKey: lineEditor?.errors[node.id] ? `receipts.validation.${lineEditor.errors[node.id]}` : undefined },
    }
    if (node.id === 'paragraph_331') {
      const totals = receipt.lines.map(line => receiptLineTotals(line, values.currency))
      const format = (value: number) => receiptMoney(
        String(value / 10 ** currencyPrecision(values.currency)), values.currency)
      const net = totals.reduce((sum, total) => sum + (total?.net ?? 0), 0)
      const tax = totals.every(total => total?.tax !== undefined)
        ? totals.reduce((sum, total) => sum + total!.tax!, 0) : undefined
      return { ...node, props: { ...node.props, text: `Line totals: net ${format(net)} + tax `
        + `${tax === undefined ? '—' : format(tax)} = ${tax === undefined ? '—' : format(net + tax)}. `
        + `Document total: ${amount(receipt)}.` } }
    }
    if ((id.includes('source') || id.startsWith('evidence_view')) && !sourceAvailable
      && (node.component === 'image' || target?.endsWith('_download'))) return null
    if (id === 'supplier_eurotrain' && node.component === 'section' && target === 'receipt_fx') return row(domain.byId.eurotrain!, session)
    return node
  })
  if (['receipts', 'receipts_page_2', 'receipt_filtered', 'review_queue', 'ready_queue'].includes(id)) {
    const records = Object.values(domain.byId).filter(item => item.status !== 'Deleted'
      && (item.id !== 'office-email' || domain.duplicate.kind !== 'pending')
      && (id !== 'review_queue' || item.status === 'Needs review') && (id !== 'ready_queue' || item.status === 'Ready'))
    const extras = financeRecordNodes(result, session.state).filter(node => !knownRows.has(route(node) ?? ''))
    result = replaceFinanceRecords(result, [...records.map(item => row(item, session)), ...extras])
    if (id === 'receipts') result = appendFinanceContent(result, [translatedButton('receipt-add-manual', 'addManual', 'receipt_manual')])
  }
  if (id === 'receipt_lines') result = appendFinanceContent(result, receipt.lines.map(line => ({
    ...financeRecordRow(`receipt-line-edit:${line.id}`, line.description,
      `${line.quantity} × ${receiptMoney(line.price, values.currency)} · ${line.tax}`, '', 'receipt_line_new'),
  })))
  if (id === 'receipt_processing') result = appendFinanceContent(result,
    [translatedButton('receipt-processing-check', 'checkProcessing', 'receipt_review')])
  if (['receipt_fx_ready', 'receipt_jpy_ready', 'receipt_kwd_ready', 'internet_ready', 'office_email_ready'].includes(id)) {
    result = appendFinanceContent(result, [translatedButton('receipt-edit-record', 'editReceipt', 'receipt_edit_ready')])
  }
  if (id === 'receipt_bulk' && domain.errors.checkbox_543) result = appendFinanceContent(result, [{
    id: 'receipt-selection-error', component: 'alert', props: { variant: 'error', textKey: 'receipts.validation.choice' },
  }])
  if ((id.includes('source') || id.startsWith('evidence_view')) && !sourceAvailable) result = appendFinanceContent(result,
    [{ ...financeParagraph('receipt-source-unavailable', ''), props: { textKey: 'receipts.sourceUnavailable' } }])
  return presentReceiptReview(result, id)
}
