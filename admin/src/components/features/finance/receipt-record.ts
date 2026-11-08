import type { FinanceCommand, FinanceSession, FinanceTransition } from './finance-records'
import type { MockNode, MockScreen, MockState } from './mock-types'
import { commitReceipt, discardReceiptDraft, receiptDirty, receiptFields,
  receiptForScreen, receiptIdForScreen } from './receipt-editor'
import { associateReceiptMovement, getReceipt, receiptsForMovement, updateReceiptDomain } from './receipt-model'
import { reduceReceiptDecisions } from './receipt-decisions'
import { reduceReceiptCapture } from './receipt-capture'
import { reduceReceiptLines } from './receipt-lines'
import { reduceReceiptDelivery } from './receipt-delivery'
export { receiptFieldValues, editReceiptField } from './receipt-editor'
export { projectReceiptRecord } from './receipt-projection'

export const receiptViewState = (session: FinanceSession, screen = ''): MockState => {
  const { byId, duplicate, conflicts } = session.records.receipts
  const scoped = screen.startsWith('receipt_') || screen.startsWith('linked_receipt') || screen === 'agent_xero'
  const current = scoped ? receiptForScreen(screen, session) : byId.office!
  const newTransaction = screen.startsWith('new_transaction_') || screen === 'transaction_new'
  const evidence = newTransaction ? Boolean(session.records.receipts.movementTask?.evidenceReceiptId)
    : screen.startsWith('transaction_evidence') ? receiptsForMovement(session,
      session.records.ledger.selectedMovementId).length > 0 : Boolean(current.movementId)
  return { ...session.state, office_ready: current.status === 'Ready',
    office_deleted: byId.office!.status === 'Deleted', office_category_saved: current.revision > 0,
    office_review_linked: Boolean(current.movementId), evidence_linked: evidence,
    office_duplicate_decision: duplicate.kind, office_canonical: duplicate.canonicalId === 'office' ? 'First upload' : 'Email copy',
    office_email_is_ready: byId['office-email']!.status === 'Ready', euro_ready: byId.eurotrain!.status === 'Ready',
    internet_is_ready: byId.internet!.status === 'Ready', harbour_category: byId.harbour!.values.category,
    damaged_stage: byId.damaged!.status, locked_stage: byId.locked!.status,
    damaged_source: byId.damaged!.sources.find(source => source.id === byId.damaged!.sourceId)?.filename ?? '',
    scan_single_status: byId.office!.status, scan_reordered_status: byId.office!.status,
    receipt_conflict_resolved: conflicts.office?.status === 'resolved',
  }
}
export const receiptHome = (id: string, session: FinanceSession, editing = false): string => {
  const receipt = getReceipt(session, id)
  if (!receipt || receipt.status === 'Deleted') return 'receipt_deleted'
  if (receipt.status === 'Duplicate') return 'receipt_duplicate'
  const special: Record<string, string> = { harbour: 'receipt_ready', eurotrain: 'receipt_fx', tokyo: 'receipt_jpy',
    kuwait: 'receipt_kwd', internet: 'internet_review', damaged: 'damaged_review',
    locked: receipt.reviewMethod === 'manual' ? 'locked_manual_review' : 'locked_review',
    'office-email': 'office_email_review' }
  const review = special[id] ?? 'receipt_review'
  if (editing || receipt.status !== 'Ready') return receipt.status === 'Processing'
    ? id === 'damaged' ? 'damaged_processing' : id === 'locked' ? 'locked_processing' : 'receipt_processing'
    : receipt.status === 'Failed' ? id === 'damaged' ? 'receipt_failed' : 'locked_manual' : review
  return ({ eurotrain: 'receipt_fx_ready', tokyo: 'receipt_jpy_ready', kuwait: 'receipt_kwd_ready',
    internet: 'internet_ready', damaged: 'damaged_ready',
    locked: receipt.reviewMethod === 'manual' ? 'locked_manual_ready' : 'locked_ready',
    'office-email': 'office_email_ready', harbour: 'receipt_ready' } as Record<string, string>)[id]
    ?? (receipt.movementId ? 'receipt_ready_linked' : 'receipt_ready_unlinked')
}
const saves = new Set(['button_301', 'button_302', 'button_4104', 'button_387', 'button_320',
  'button_1995', 'button_2016', 'button_2006', 'button_2381', 'button_2984', 'button_3015', 'button_3070',
  'button_2992', 'button_3075', 'button_4307', 'button_3584', 'button_3595'])
const ready = new Set(['button_302', 'button_4104', 'button_1995', 'button_2016', 'button_2006',
  'button_2381', 'button_3015', 'button_2992', 'button_3075', 'button_4307', 'button_3584', 'button_3595'])

export const reduceReceiptRecord = (command: FinanceCommand, transition: FinanceTransition): FinanceTransition => {
  let { session, destination } = transition
  const { nodeId = '', screen } = command
  if (nodeId === 'button_321' || destination !== screen
    && ['damaged_replace', 'locked_replace'].includes(destination ?? '')) {
    const id = nodeId === 'button_321' ? receiptIdForScreen(screen, session)
      : destination === 'damaged_replace' ? 'damaged' : 'locked'
    session = updateReceiptDomain(session, { sourceTask: { receiptId: id,
      mode: nodeId === 'button_321' ? 'attach' : 'replace', returnRoute: screen } })
  }
  if (destination === 'receipt_edit_ready' && receiptIdForScreen(screen, session) !== session.records.receipts.selectedId) {
    session = updateReceiptDomain(session, { selectedId: receiptIdForScreen(screen, session) })
  }
  if (nodeId.startsWith('receipt-target:')) {
    const id = nodeId.slice('receipt-target:'.length), receipt = getReceipt(session, id)
    session = updateReceiptDomain(session, { selectedId: id,
      ...destination?.startsWith('evidence_view') ? { intake: { ...session.records.receipts.intake,
        sourceView: { receiptId: id, sourceId: receipt?.sourceId ?? '', returnRoute: 'transaction_evidence',
          movementId: session.records.ledger.selectedMovementId },
      } } : {},
    })
  }
  if (nodeId.startsWith('receipt-open:')) {
    const id = nodeId.slice('receipt-open:'.length)
    session = updateReceiptDomain(session, { selectedId: id })
    destination = receiptHome(id, session)
  }
  if (destination === 'receipt_manual' && (screen === 'upload' || nodeId === 'receipt-add-manual')) {
    session = updateReceiptDomain(session, { selectedId: `manual-${session.records.receipts.nextId}` })
  }
  if (['button_4275', 'button_4276', 'button_4277'].includes(nodeId)) {
    session = updateReceiptDomain(session, { selectedId: session.records.receipts.duplicate.canonicalId })
    destination = receiptHome(session.records.receipts.duplicate.canonicalId, session)
  }
  if (saves.has(nodeId)) {
    const committed = commitReceipt(session, screen, ready.has(nodeId))
    session = committed.session
    destination = committed.ok ? ready.has(nodeId) ? receiptHome(receiptIdForScreen(screen, session), session)
      : 'receipt_saved' : screen
  }
  if (nodeId === 'button_2446' || nodeId === 'button_3499' || nodeId === 'button_1930') {
    const committed = commitReceipt(session, screen, false)
    session = committed.session
    destination = committed.ok ? screen === 'receipt_precision_error' ? 'receipt_jpy'
      : screen === 'kwd_precision_error' ? 'receipt_kwd' : 'receipt_review' : screen
  }
  if (nodeId === 'button_388') {
    const receipt = receiptForScreen(screen, session)
    session = discardReceiptDraft(session, receipt.id)
    destination = receiptHome(receipt.id, session)
  }
  if (nodeId === 'button_303' && !receiptDirty(session, screen)) destination = 'receipts'
  const pending = session.records.receipts.pendingLeave
  if (pending && ['button_442', 'button_443', 'button_444', 'receipt-leave-save', 'receipt-leave-discard',
    'receipt-leave-keep'].includes(nodeId)) {
    if (['button_442', 'receipt-leave-save'].includes(nodeId)) {
      const result = commitReceipt(session, pending.screen, false)
      session = result.session
      destination = result.ok ? pending.destination : pending.screen
    } else if (['button_443', 'receipt-leave-discard'].includes(nodeId)) {
      session = discardReceiptDraft(session, pending.receiptId); destination = pending.destination
    } else destination = pending.screen
    session = updateReceiptDomain(session, { pendingLeave: undefined })
  } else if (!saves.has(nodeId) && nodeId !== 'button_388' && destination && destination !== screen
    && !(screen === 'receipt_precision_error' && destination === 'receipt_jpy'
      || screen === 'kwd_precision_error' && destination === 'receipt_kwd')
    && receiptDirty(session, screen) && !['receipt_lines', 'receipt_history', 'receipt_source', 'linked_receipt_source',
      'receipt_conflict', 'receipt_precision_error', 'kwd_precision_error', 'supplier_picker', 'supplier_defaults',
      'receipt_invalid', 'team_switch', 'offline'].includes(destination)) {
    session = updateReceiptDomain(session, { pendingLeave: { receiptId: receiptIdForScreen(screen, session),
      screen, destination: destination === 'unsaved_receipt' ? 'receipts' : destination } })
    destination = screen
  }
  for (const reduce of [reduceReceiptDecisions, reduceReceiptCapture, reduceReceiptLines,
    reduceReceiptDelivery]) {
    const next = reduce(command, { session, destination }); session = next.session; destination = next.destination
  }
  if (['button_3393', 'section_3400'].includes(nodeId)) {
    const unlink = nodeId === 'button_3393'
    if (screen.startsWith('new_transaction_')) {
      const task = session.records.receipts.movementTask
      session = updateReceiptDomain(session, { movementTask: {
        ...task, receiptId: task?.receiptId ?? '', mode: 'create', returnRoute: task?.returnRoute ?? 'transaction_new',
        evidenceReceiptId: unlink ? undefined : getReceipt(session, 'office')?.status === 'Deleted' ? undefined : 'office',
      } })
    } else {
      const movementId = session.records.ledger.selectedMovementId
      const id = unlink ? receiptsForMovement(session, movementId)[0]?.id : 'office'
      if (id) session = associateReceiptMovement(session, id, unlink ? undefined : movementId)
    }
  }
  return { session: { ...session, state: receiptViewState(session) }, destination }
}

export const receiptDestination = (route: string, session: FinanceSession): string => {
  const id = route.replace(/^m_/, '')
  if (['duplicate_compare', 'duplicate_confirm', 'duplicate_separate'].includes(id)
    && ['office', 'office-email'].some(key => getReceipt(session, key)?.status === 'Deleted')) return 'duplicates'
  const generic = ['receipt_review', 'receipt_edit_ready', 'linked_receipt_edit', 'receipt_history', 'receipt_delete',
    'receipt_ready_linked', 'receipt_ready_unlinked', 'receipt_source', 'receipt_source_2',
    'linked_receipt_source', 'linked_receipt_source_2', 'receipt_processing', 'scan_single_source',
    'scan_reordered_source', 'scan_single_review', 'scan_reordered_review']
  const owner = receiptIdForScreen(id, session)
  const receipt = getReceipt(session, owner)
  if (id.startsWith('evidence_view') && !receipt) return 'receipt_deleted'
  if (!receipt && generic.includes(id)) return 'receipt_deleted'
  if (receiptFields[id] && session.records.receipts.drafts[owner]) return id
  if (receipt?.status === 'Deleted' && (generic.includes(id) || id.startsWith('evidence_view')
    || id === 'office_email_source')) return 'receipt_deleted'
  if (['receipt_review', 'receipt_ready_linked', 'receipt_ready_unlinked', 'receipt_ready', 'receipt_fx',
    'receipt_jpy', 'receipt_kwd', 'internet_review', 'damaged_review', 'locked_review', 'locked_manual_review',
    'office_email_review', 'scan_single_review', 'scan_reordered_review'].includes(id)) return receiptHome(owner, session)
  if (id === 'receipt_failed' && receipt?.status !== 'Failed') return receiptHome('damaged', session)
  return id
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
