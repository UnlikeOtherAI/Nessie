import { appendFinanceContent, financeButton, financeMoney, financeRecordRow,
  mapFinanceScreen, replaceFinanceBody, type FinanceSession } from './finance-records'
import { financeMovement, financeMovements } from './ledger-model'
import { financeRecordNodes, replaceFinanceRecords } from './finance-collections'
import { getReceipt, receiptMoney, receiptsForMovement, type ReceiptRecord } from './receipt-model'
import { receiptCashCandidate } from './cash-handoff'
import { receiptForScreen } from './receipt-editor'
import { ledgerDetailRoute, ledgerMovementForScreen, ledgerMovementRoutes } from './ledger-identity'
import { receiptHome } from './receipt-record'
import type { MockNode, MockScreen } from './mock-types'

export const cashButton = (id: string, key: string, route: string): MockNode => ({
  ...financeButton(id, key, route), props: { labelKey: `cashJoins.${key}`, variant: 'secondary' },
})
const evidenceRow = (receipt: ReceiptRecord, id: string, route: string,
  showSource = false): MockNode => financeRecordRow(id,
  [receipt.values.supplier, receipt.values.reference
    || receipt.sources.find(item => item.id === receipt.sourceId)?.filename || ''].filter(Boolean).join(' · '),
  `${receipt.values.date} · ${receipt.status}` + (showSource
    ? ` · ${receipt.sources.find(item => item.id === receipt.sourceId)?.filename ?? ''}` : ''),
  receiptMoney(receipt.values.total, receipt.values.currency), route)
const controls = (screen: MockScreen): MockNode[] => {
  const visit = (nodes: MockNode[]): MockNode[] => nodes.flatMap(node => node.pane
    ? [] : [node, ...visit(node.children ?? [])])
  return visit(screen.content.slice(2)).filter(node => node.component === 'button')
}
export const projectCashHandoff = (source: MockScreen, id: string, session: FinanceSession): MockScreen => {
  let screen = source
  const task = session.records.receipts.movementTask
  const receipt = receiptForScreen(id, session)
  const evidence = task?.evidenceReceiptId ? getReceipt(session, task.evidenceReceiptId) : undefined
  if (['receipt_fx_ready', 'receipt_jpy_ready', 'receipt_kwd_ready', 'internet_ready', 'office_email_ready',
    'damaged_ready', 'locked_ready', 'locked_manual_ready'].includes(id) && receipt.status === 'Ready'
    && !receipt.movementId) {
    screen = appendFinanceContent(screen, [cashButton('cash-receipt-create', 'createTransaction', 'transaction_new'),
      cashButton('cash-receipt-choose', 'chooseTransaction', 'receipt_match')])
  }
  if (receipt.movementId && ['receipt_fx_ready', 'receipt_jpy_ready', 'receipt_kwd_ready', 'internet_ready',
    'office_email_ready', 'damaged_ready', 'locked_ready', 'locked_manual_ready'].includes(id)) {
    const cash = financeMovement(session, receipt.movementId)
    if (cash) screen = appendFinanceContent(screen, [financeRecordRow('cash-receipt-movement',
      `Linked transaction · ${cash.payee}`, `${cash.date} · ${cash.account}`, financeMoney(cash.amount, cash.currency),
      ledgerDetailRoute(cash.id), cash.id)])
  }
  if (id === 'transaction_new') {
    if (evidence?.values.type === 'Credit note') screen = mapFinanceScreen(screen, node => node.id === 'select_617'
      ? { ...node, props: { ...node.props, options: ['Refund'], optionKeys: { Refund: 'cashJoins.refundType' } } } : node)
    screen = mapFinanceScreen(screen, node => node.id === 'section_633' ? evidence && evidence.status !== 'Deleted'
      ? evidenceRow(evidence, node.id, 'new_transaction_evidence') : null : node)
    if (task?.mode === 'create') screen = appendFinanceContent(screen, [cashButton('cash-task-cancel',
    'cancelTask', task.returnRoute)])
  }
  if (id === 'new_transaction_evidence' || id === 'new_transaction_evidence_unlinked') {
    screen = replaceFinanceBody(screen, [
      ...evidence && evidence.status !== 'Deleted'
    ? [evidenceRow(evidence, 'cash-draft-evidence', 'evidence_view_new')] : [],
      ...controls(screen).filter(node => evidence || node.id !== 'button_3393'),
    ])
  }
  if (id === 'new_transaction_evidence_pick' || id === 'transaction_evidence_pick') {
    screen = mapFinanceScreen(screen, node => node.component === 'heading' && node.props?.level === 1
      ? { ...node, props: { ...node.props, textKey: 'intakeFiles.receiptEvidence' } } : node)
    screen = replaceFinanceBody(screen, [
    ...Object.values(session.records.receipts.byId).filter(item => !['Deleted', 'Duplicate'].includes(item.status))
      .map(item => evidenceRow(item, `${id.startsWith('new_') ? 'cash-evidence-pick:' : 'cash-existing-evidence-pick:'}${item.id}`,
        id.startsWith('new_') ? 'new_transaction_evidence' : 'transaction_evidence', true)),
    ...controls(screen),
    ])
  }
  if (id === 'receipt_match') {
    const rows = financeMovements(session).filter(item => receiptCashCandidate(session,
    task?.receiptId ?? receipt.id, item.id))
      .map(item => financeRecordRow(`movement-${item.id}`, `${item.payee} · ${item.reference}`,
        `${item.date} · ${item.account}`, financeMoney(item.amount, item.currency), 'receipt_match_confirm', item.id))
    screen = replaceFinanceRecords(screen, rows, true)
  }
  if (task?.mode === 'choose' && ['transactions', 'transactions_page_2', 'transactions_no_matches',
    'transactions_filtered'].includes(id)) {
    screen = replaceFinanceRecords(screen, financeRecordNodes(screen, session.state).filter(node => {
      const movementId = node.interaction?.find(action => action.stateKey === 'finance_movement')?.value
      return typeof movementId === 'string' && receiptCashCandidate(session, task.receiptId, movementId)
    }).map(node => ({ ...node, interaction: node.interaction?.map(action => action.type === 'navigation'
      ? { ...action, targetRoute: 'receipt_match_confirm' } : action) })), true)
    screen = appendFinanceContent(screen, [cashButton('cash-task-cancel', 'cancelTask', task.returnRoute)])
  }
  if (id === 'receipt_match_confirm') {
    const selected = task?.selectedMovementId && financeMovement(session, task.selectedMovementId)
    screen = replaceFinanceBody(screen, [
      evidenceRow(receipt, 'cash-confirm-receipt', task?.returnRoute ?? 'receipt_ready_unlinked'),
      ...selected ? [financeRecordRow('cash-confirm-movement', `${selected.payee} · ${selected.reference}`,
        `${selected.date} · ${selected.account}`, financeMoney(selected.amount, selected.currency),
    'receipt_match_confirm', selected.id)] : [],
      ...controls(screen).filter(node => selected || node.id !== 'button_539'),
    ])
  }
  const selected = ledgerMovementForScreen(session, id)
  const linked = selected && receiptsForMovement(session, selected.id)
  if ((id === 'transaction' || Object.hasOwn(ledgerMovementRoutes, id) && id !== 'transaction_split') && selected) {
    screen = mapFinanceScreen(screen, node => {
      const route = node.interaction?.find(action => action.type === 'navigation')?.targetRoute ?? ''
      return ['section_610', 'section_3390', 'ledger-harbour-evidence'].includes(node.id)
        || node.component === 'section' && /^(receipt_|harbour_source)/.test(route) ? null : node
    })
    screen = appendFinanceContent(screen, linked?.map(item => ({
      ...evidenceRow(item, `receipt-target:${item.id}`, receiptHome(item.id, session)),
    })) ?? [])
    screen = appendFinanceContent(screen, [cashButton('cash-manage-evidence', 'manageEvidence', 'transaction_evidence')])
  }
  if (id === 'transaction_evidence') {
    screen = replaceFinanceBody(screen, [
      ...linked?.map(item => evidenceRow(item, `receipt-target:${item.id}`, 'evidence_view')) ?? [],
      ...controls(screen).filter(node => (node.id !== 'button_3393' || linked?.length === 1)
        && (node.id !== 'button_3392' || linked?.length)),
      ...linked && linked.length > 1 ? linked.map(item => ({
        ...cashButton(`cash-evidence-unlink:${item.id}`, 'unlinkEvidence', 'transaction_evidence'),
        props: { labelKey: 'cashJoins.unlinkEvidence', labelValues: { name: item.values.supplier || item.values.reference } },
      })) : [],
    ])
  }
  if (id === 'receipt_ready_linked') {
    const cash = receipt.movementId && financeMovement(session, receipt.movementId)
    screen = mapFinanceScreen(screen, node => {
      if (node.id === 'section_1794') return cash ? financeRecordRow(node.id, `Linked transaction · ${cash.payee}`,
        `${cash.date} · ${cash.account} · ${cash.reference}`, financeMoney(cash.amount, cash.currency), 'transaction') : null
      return node.id === 'paragraph_1795' ? { ...node, props: { ...node.props,
        text: `${receiptMoney(receipt.values.total, receipt.values.currency)} · `
          + (cash ? `${cash.payee} · ${financeMoney(cash.amount, cash.currency)} · ${cash.date}` : '—'),
      } } : node
    })
  }
  return screen
}
