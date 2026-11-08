import type { FinanceCommand, FinanceSession, FinanceTransition } from './finance-records'
import { financeAccounts, financeMovement, clearLedgerFields, ledgerDraftId,
  selectLedgerMovement, updateLedger } from './ledger-model'
import { associateReceiptMovement, currencyCode, getReceipt, updateReceiptDomain } from './receipt-model'
import { receiptForScreen } from './receipt-editor'
import { ledgerDetailRoute, ledgerMovementForScreen } from './ledger-identity'
import { updateBusiness } from './business-model'

const newFlow = new Set(['transaction_new', 'new_transaction_evidence', 'new_transaction_evidence_pick',
  'new_transaction_evidence_attach', 'evidence_view_new', 'evidence_view_new_2', 'office_split', 'templates',
  'template_edit', 'template_income', 'template_transfer', 'reconcile_reopen'])
export const receiptCashCandidate = (session: FinanceSession, receiptId: string, movementId: string): boolean => {
  const receipt = getReceipt(session, receiptId), movement = financeMovement(session, movementId)
  return Boolean(receipt && !['Deleted', 'Duplicate'].includes(receipt.status) && movement
    && movement.currency === currencyCode(receipt.values.currency)
    && (receipt.values.type === 'Credit note' ? Number(movement.amount) > 0 && movement.kind === 'refund'
      : Number(movement.amount) < 0 && ['expense', 'fee'].includes(movement.kind ?? '')))
}
const prefill = (session: FinanceSession, receiptId: string): FinanceSession => {
  const receipt = getReceipt(session, receiptId)!
  const v = receipt.values, currency = currencyCode(v.currency)
  const account = financeAccounts(session).find(item => !item.archived && item.currency === currency)
  return { ...session, fields: { ...session.fields, ...Object.fromEntries(Object.entries({
    select_617: v.type === 'Credit note' ? 'Refund' : 'Expense',
    input_618: v.supplier, input_621: v.total, input_622: v.date,
    select_619: account ? `${account.name} · ${account.currency}` : '', select_624: v.category,
    input_625: v.reference, input_626: '', input_627: v.tags,
  }).map(([key, value]) => [`transaction_new:${key}`, value])) } }
}
export const discardCashTask = (session: FinanceSession): FinanceSession => {
  const task = session.records.receipts.movementTask
  if (!task) return session
  if (task.mode === 'choose') return updateReceiptDomain(session, { movementTask: undefined })
  const ledger = session.records.ledger, id = task.draftId ?? ledger.draftIds.transaction_new
  const receipts = session.records.receipts, source = receipts.sourceTask
  const ownsSource = source?.returnRoute.startsWith('new_transaction_') || source?.returnRoute === 'transaction_new'
  return updateReceiptDomain(updateLedger(clearLedgerFields(clearLedgerFields(session, 'transaction_new'), 'office_split'),
    { splitDraft: undefined, error: undefined,
      cancelledDraftIds: [...new Set([...ledger.cancelledDraftIds, ...id ? [id] : []])] }), {
    movementTask: undefined, ...ownsSource ? { sourceTask: undefined, intake: { ...receipts.intake,
      fileDrafts: Object.fromEntries(Object.entries(receipts.intake.fileDrafts)
        .filter(([key]) => !key.startsWith('new_transaction_'))),
    } } : {},
  })
}
export const returnedFromCashTask = (session: FinanceSession, screen: string): boolean => {
  const task = session.records.receipts.movementTask
  return Boolean(task && (task.receiptId
    ? ['receipt_ready_linked', 'receipt_ready_unlinked', 'receipt_ready', 'receipt_fx_ready', 'receipt_jpy_ready',
      'receipt_kwd_ready', 'internet_ready', 'office_email_ready', 'damaged_ready', 'locked_ready', 'locked_manual_ready']
      .includes(screen) && receiptForScreen(screen, session).id === task.receiptId
    : screen === task.returnRoute.split('?')[0]))
}

/** Runs after domain reducers: owning task references win over ambient record selection. */
export const reduceCashHandoff = (command: FinanceCommand, result: FinanceTransition,
  previous: FinanceSession): FinanceTransition => {
  let { session, destination } = result
  const { screen, nodeId = '' } = command
  const starting = ['button_353', 'button_535', 'button_534'].includes(nodeId)
    || ['cash-receipt-create', 'cash-receipt-choose'].includes(nodeId)
    || destination === 'receipt_match' && !['receipt_match_confirm', 'transactions'].includes(screen)
  if (starting) {
    const receipt = receiptForScreen(screen, previous)
    if (!getReceipt(session, receipt.id) || ['Deleted', 'Duplicate'].includes(receipt.status)) {
      return { session: updateReceiptDomain(session, { movementTask: undefined }), destination: 'receipt_deleted' }
    }
    const create = destination === 'transaction_new'
    session = updateReceiptDomain(session, { selectedId: receipt.id, movementTask: { receiptId: receipt.id,
      mode: create ? 'create' : 'choose', returnRoute: receipt.movementId
    ? 'receipt_ready_linked' : 'receipt_ready_unlinked',
      evidenceReceiptId: receipt.id, ...create ? { draftId: ledgerDraftId(session, 'transaction_new') }
        : previous.records.receipts.movementTask?.receiptId === receipt.id
          ? { selectedMovementId: previous.records.receipts.movementTask.selectedMovementId } : {} } })
    if (create) session = prefill(session, receipt.id)
  }
  if (!starting && destination === 'transaction_new' && !newFlow.has(screen) && !screen.startsWith('new_transaction_')) {
    session = updateReceiptDomain(session, { movementTask: { receiptId: '', mode: 'create', returnRoute: screen,
      draftId: ledgerDraftId(session, 'transaction_new') } })
  }
  if (screen === 'transaction_new' && destination?.startsWith('new_transaction_')
    && !session.records.receipts.movementTask) session = updateReceiptDomain(session, { movementTask: {
    receiptId: '', mode: 'create', returnRoute: 'transactions', draftId: ledgerDraftId(session, 'transaction_new'),
  } })
  let task = session.records.receipts.movementTask
  if (nodeId.startsWith('cash-evidence-unlink:')) {
    const id = nodeId.slice('cash-evidence-unlink:'.length)
    if (getReceipt(session, id)?.movementId === previous.records.ledger.selectedMovementId) {
      session = associateReceiptMovement(session, id, undefined)
    }
    destination = 'transaction_evidence'
  }
  if (nodeId.startsWith('cash-existing-evidence-pick:')) {
    const id = nodeId.slice('cash-existing-evidence-pick:'.length)
    session = associateReceiptMovement(session, id, previous.records.ledger.selectedMovementId)
    destination = 'transaction_evidence'
  }
  if (task && nodeId.startsWith('cash-evidence-pick:')) {
    const id = nodeId.slice('cash-evidence-pick:'.length), receipt = getReceipt(session, id)
    if (receipt && !['Deleted', 'Duplicate'].includes(receipt.status)) session = updateReceiptDomain(session,
      { movementTask: { ...task, evidenceReceiptId: id } })
    destination = 'new_transaction_evidence'
  }
  if (task?.mode === 'choose') {
    const chosen = command.actions.find(action => action.stateKey === 'finance_movement')?.value
    if (typeof chosen === 'string' && ['transactions', 'transactions_page_2', 'receipt_match'].includes(screen)) {
      if (!receiptCashCandidate(session, task.receiptId, chosen)) return { session, destination: screen }
      task = { ...task, selectedMovementId: chosen }
      session = updateReceiptDomain(session, { movementTask: task })
      destination = 'receipt_match_confirm'
    }
    if (nodeId === 'button_539') {
      const id = task.selectedMovementId
      if (!id || !receiptCashCandidate(session, task.receiptId, id)) return { session, destination: 'receipt_match' }
      session = associateReceiptMovement(session, task.receiptId, id)
      session = updateReceiptDomain(session, { selectedId: task.receiptId, movementTask: undefined })
      session = selectLedgerMovement(session, id, { kind: 'receipt', id: task.receiptId,
    returnRoute: task.returnRoute })
      destination = 'receipt_ready_linked'
    } else if (nodeId === 'cash-task-cancel'
    || ['receipt_ready_linked', 'receipt_ready_unlinked', 'receipts'].includes(destination ?? '')
      && !starting) {
      session = updateReceiptDomain(session, { selectedId: task.receiptId, movementTask: undefined })
      destination = task.returnRoute
    }
  }
  task = session.records.receipts.movementTask
  if (task?.mode === 'create' && screen === 'transaction_new' && nodeId === 'button_634'
    && session.records.ledger.submissions.transaction_new === (task.draftId ?? ledgerDraftId(session, screen))) {
    const id = session.records.ledger.submissions.transaction_new!
    const movement = financeMovement(session, id)
    if (!movement) return { session, destination: 'transactions' }
    const evidence = task.evidenceReceiptId && getReceipt(session, task.evidenceReceiptId)
    if (evidence && !['Deleted', 'Duplicate'].includes(evidence.status)) {
      session = associateReceiptMovement(session, evidence.id, id)
    }
    session = selectLedgerMovement(updateReceiptDomain(session, { movementTask: undefined }), id,
      task.receiptId ? { kind: 'receipt', id: task.receiptId, returnRoute: task.returnRoute } : undefined)
    destination = ledgerDetailRoute(id)
  } else if (task?.mode === 'create' && (nodeId === 'cash-task-cancel'
    || screen === 'transaction_new' && destination && !newFlow.has(destination)
      && nodeId !== 'button_634')) {
    session = updateReceiptDomain(discardCashTask(session), { selectedId: task.receiptId
    || session.records.receipts.selectedId })
    destination = task.returnRoute
  }
  if ((['receipt_ready_linked', 'receipt_ready_unlinked', 'receipt_match_confirm'].includes(screen)
    || nodeId === 'cash-receipt-movement')
    && destination === 'transaction') {
    const receipt = receiptForScreen(screen, session), id = receipt.movementId
    if (!id || !financeMovement(session, id)) return { session, destination: 'receipt_match' }
    session = selectLedgerMovement(session, id, { kind: 'receipt', id: receipt.id, returnRoute: screen })
    destination = ledgerDetailRoute(id)
  }
  if (nodeId.startsWith('cash-allocation-open:')) {
    const id = nodeId.slice('cash-allocation-open:'.length), allocation = session.records.business.allocations[id]
    if (allocation && financeMovement(session, allocation.movementId)) {
      session = updateBusiness(session, { selectedAllocation: id, error: undefined })
      session = selectLedgerMovement(session, allocation.movementId, { kind: 'allocation', id, returnRoute: screen })
    } else destination = screen
  }
  if (['cash-edit', 'cash-delete'].includes(nodeId)) {
    const cash = ledgerMovementForScreen(previous, screen)
    if (cash) session = selectLedgerMovement(session, cash.id, { kind: 'allocation', id: cash.id, returnRoute: screen })
    else destination = screen
  }
  if (['invoice_payment', 'supplier_payment'].includes(destination ?? '')) {
    const allocation = session.records.business.allocations[session.records.business.selectedAllocation ?? '']
    if (allocation) session = selectLedgerMovement(session, allocation.movementId,
      { kind: 'allocation', id: allocation.id, returnRoute: screen })
  }
  const generated = previous.records.settings.generatedScheduleId
  if (generated && ['transactions', 'transactions_page_2'].includes(screen)) {
    const chosen = command.actions.find(action => action.stateKey === 'finance_movement')?.value
    if (typeof chosen === 'string' && financeMovement(session, chosen)) session = selectLedgerMovement(session, chosen,
      { kind: 'schedule', id: generated, returnRoute: 'transactions' })
  }
  return { session, destination }
}
