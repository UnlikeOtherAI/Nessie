import type { FinanceCommand, FinanceSession, FinanceTransition } from './finance-records'
import { receiptForScreen } from './receipt-editor'
import { getReceipt, newManualReceipt, putReceipt, updateReceiptDomain, type ReceiptSource } from './receipt-model'
import type { FileChoice, ReceiptIntake } from './intake-model'

export const updateIntake = (session: FinanceSession, patch: Partial<ReceiptIntake>): FinanceSession =>
  updateReceiptDomain(session, { intake: { ...session.records.receipts.intake, ...patch } })
export const fileScreens = new Set(['upload', 'damaged_replace', 'locked_replace',
  'transaction_evidence_attach', 'new_transaction_evidence_attach'])
export const fileSelectionKey = (session: FinanceSession, screen: string): string =>
  `${screen}:${session.records.receipts.sourceTask?.receiptId ?? 'batch'}`
export const fileDraft = (session: FinanceSession, screen: string) =>
  session.records.receipts.intake.fileDrafts[fileSelectionKey(session, screen)]
export const beginFileSelection = (session: FinanceSession, screen: string, count = 1): FinanceSession =>
  updateIntake(session, {
  nextSource: session.records.receipts.intake.nextSource + Math.max(1, count),
  fileDrafts: { ...session.records.receipts.intake.fileDrafts,
    [fileSelectionKey(session, screen)]: { choices: [], checking: true,
      selection: session.records.receipts.intake.nextSource } }, fileErrors: {},
})
const types: Record<string, string> = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' }
/** Header checks constrain the local picker; they do not parse, extract or unlock a document. */
export const inspectReceiptFile = async (file: File, id: string): Promise<FileChoice> => {
  const mime = types[file.name.split('.').pop()?.toLowerCase() ?? '']
  const source: ReceiptSource = { id, filename: file.name, pages: ['file'], available: true, blob: file,
    size: file.size, mime: mime ?? file.type, lastModified: file.lastModified, origin: 'picked' }
  if (!mime || file.type && file.type !== mime && file.type !== 'application/octet-stream') return { source, error: 'unsupported' }
  if (file.size > 25 * 1024 * 1024) return { source, error: 'oversized' }
  if (!file.size) return { source, error: 'empty' }
  const bytes = new Uint8Array(await file.slice(0, 8).arrayBuffer())
  const valid = mime === 'application/pdf' ? new TextDecoder().decode(bytes).startsWith('%PDF-')
    : mime === 'image/png' ? [137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => bytes[index] === byte)
      : bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
  return { source, ...valid ? {} : { error: 'unsupported' as const } }
}
export const finishFileSelection = (session: FinanceSession, screen: string, choices: FileChoice[],
  selection = fileDraft(session, screen)?.selection): FinanceSession =>
  !selection || fileDraft(session, screen)?.selection !== selection ? session : updateIntake(session, {
    fileErrors: {}, fileDrafts: { ...session.records.receipts.intake.fileDrafts,
      [fileSelectionKey(session, screen)]: { choices, checking: false, selection } } })
export const clearFileSelection = (session: FinanceSession, screen: string): FinanceSession => {
  const fileDrafts = { ...session.records.receipts.intake.fileDrafts }
  delete fileDrafts[fileSelectionKey(session, screen)]
  return updateIntake(session, { fileDrafts, fileErrors: {} })
}
const failure = (session: FinanceSession, screen: string, error: string): FinanceTransition => ({ destination: screen,
  session: updateIntake(session, { fileErrors: { [screen]: error } }) })
const selectedSources = (session: FinanceSession, screen: string, single: boolean): ReceiptSource[] | string => {
  const draft = fileDraft(session, screen)
  if (draft?.checking) return 'checking'
  if (!draft?.choices.length) return 'chooseFile'
  if (single && draft.choices.length !== 1) return 'oneFile'
  if (draft.choices.some(choice => choice.error)) return 'invalidSelection'
  return draft.choices.map(choice => choice.source)
}
const keepBatch = (session: FinanceSession): FinanceTransition => {
  const draft = fileDraft(session, 'upload')
  if (draft?.checking) return failure(session, 'upload', 'checking')
  if (!draft?.choices.length) return failure(session, 'upload', 'chooseFile')
  const accepted = draft.choices.filter(choice => !choice.error)
  if (!accepted.length) return failure(session, 'upload', 'invalidSelection')
  const id = `batch-${session.records.receipts.intake.batches.length + 1}`, receiptIds: string[] = []
  for (const { source } of accepted) {
    const receiptId = `upload-${source.id}`, receipt = newManualReceipt(receiptId)
    receiptIds.push(receiptId)
    session = putReceipt(session, { ...receipt, status: 'Processing', sources: [source], sourceId: source.id,
      values: { ...receipt.values, reference: source.filename }, history: [{ title: 'Original retained', text: source.filename }] })
  }
  const batch = { id, receiptIds, status: 'retained' as const,
    rejected: draft.choices.filter(choice => choice.error).map(choice => ({
      filename: choice.source.filename, error: choice.error! })) }
  session = updateIntake(clearFileSelection(session, 'upload'), {
    batches: [...session.records.receipts.intake.batches, batch], selectedBatchId: id,
  })
  return { session, destination: 'upload_progress' }
}

export const reduceReceiptFiles = (command: FinanceCommand, transition: FinanceTransition): FinanceTransition => {
  let { session, destination } = transition
  const { screen, nodeId = '' } = command
  if (destination?.endsWith('evidence_attach')) {
    const receipt = receiptForScreen(screen.startsWith('new_') ? 'evidence_view_new' : 'evidence_view_edit', session)
    const explicit = session.records.receipts.sourceTask
    const id = screen.startsWith('new_') && !getReceipt(session, receipt.id)
      ? `evidence-${session.records.receipts.intake.nextSource}` : receipt.id
    session = updateReceiptDomain(session, { sourceTask: explicit ?? { receiptId: id,
      mode: 'attach', returnRoute: screen } })
  }
  if (destination === 'upload' && ['receipts', 'overview', 'overview_empty', 'intake'].includes(screen)) {
    session = updateReceiptDomain(session, { sourceTask: undefined })
  }
  if (nodeId.startsWith('receipt-original-open:')) {
    const [, receiptId, sourceId] = nodeId.split(':')
    const receipt = getReceipt(session, receiptId!)
    if (!receipt || receipt.status === 'Deleted') return { session, destination: 'receipt_deleted' }
    session = updateReceiptDomain(session, { selectedId: receipt.id })
    session = updateIntake(session, { sourceView: { receiptId: receipt.id, sourceId: sourceId!, returnRoute: screen } })
    destination = 'receipt_source'
  } else if (['receipt-original-next', 'receipt-original-previous'].includes(nodeId)) {
    const receipt = receiptForScreen(screen, session), view = session.records.receipts.intake.sourceView
    const sourceId = view?.receiptId === receipt.id ? view.sourceId : receipt.sourceId ?? ''
    const source = receipt.sources.find(item => item.id === sourceId)
    const page = view?.receiptId === receipt.id ? view.page ?? (screen.endsWith('_2') ? 1 : 0) : screen.endsWith('_2') ? 1 : 0
    session = updateReceiptDomain(session, { selectedId: receipt.id })
    session = updateIntake(session, { sourceView: { ...view, receiptId: receipt.id, sourceId,
      returnRoute: view?.receiptId === receipt.id ? view.returnRoute : 'receipt_review',
      page: Math.max(0, Math.min((source?.pages.length ?? 1) - 1, page + (nodeId.endsWith('next') ? 1 : -1))) } })
  } else if (destination && ['receipt_source', 'linked_receipt_source'].includes(destination) && !screen.includes('source')) {
    session = updateIntake(session, { sourceView: undefined })
  }
  if (nodeId === 'receipt-original-attach' || nodeId === 'receipt-original-replace') {
    const receipt = receiptForScreen(screen, session)
    session = updateReceiptDomain(session, { sourceTask: { receiptId: receipt.id,
      mode: nodeId.endsWith('replace') ? 'replace' : 'attach', returnRoute: screen,
      sourceView: session.records.receipts.intake.sourceView } })
    if (!session.records.receipts.pendingLeave) destination = 'upload'
  }
  const isCommit = ['button_2863', 'button_2999', 'button_3003', 'button_3404', 'receipt-files-save'].includes(nodeId)
  if (isCommit) {
    const task = session.records.receipts.sourceTask
    if (screen === 'upload' && !task) {
      const draft = fileDraft(session, screen)
      if (draft?.choices.some(choice => choice.error)) return { session, destination: 'upload_invalid' }
      return keepBatch(session)
    }
    const sources = selectedSources(session, screen, true)
    if (typeof sources === 'string') return failure(session, screen, sources)
    if (!task) return failure(session, screen, 'missingReceipt')
    const receipt = getReceipt(session, task.receiptId) ?? (screen === 'new_transaction_evidence_attach'
      ? newManualReceipt(task.receiptId) : undefined)
    if (!receipt || receipt.status === 'Deleted') return failure(session, screen, 'missingReceipt')
    const source = sources[0]!
    session = putReceipt(session, { ...receipt, sources: [...receipt.sources, source],
      sourceId: task.mode === 'replace' || !receipt.sourceId ? source.id : receipt.sourceId,
      status: task.mode === 'replace' ? 'Processing' : receipt.status, revision: receipt.revision + 1,
      history: [{ title: task.mode === 'replace' ? 'Original replaced; review required' : 'Original attached',
        text: source.filename }, ...receipt.history] })
    session = clearFileSelection(session, screen)
    if (screen === 'new_transaction_evidence_attach') {
      const movementTask = session.records.receipts.movementTask
      session = updateReceiptDomain(session, { movementTask: { ...movementTask,
        receiptId: movementTask?.receiptId ?? receipt.id,
        mode: 'create', returnRoute: movementTask?.returnRoute ?? 'transaction_new', evidenceReceiptId: receipt.id } })
    }
    session = updateIntake(session, { sourceView: task.mode === 'attach' ? task.sourceView : undefined })
    session = updateReceiptDomain(session, { selectedId: receipt.id, sourceTask: undefined })
    destination = task.mode === 'replace' ? 'receipt_processing' : task.returnRoute
  }
  if (nodeId === 'receipt-files-keep-subset') {
    const result = keepBatch(session)
    return { ...result, destination: result.destination === 'upload_progress' ? 'upload_valid_subset' : result.destination }
  }
  if (nodeId === 'receipt-files-cancel' || fileScreens.has(screen) && destination && destination !== screen
    && !isCommit && !['upload_invalid', 'upload_valid_subset'].includes(destination)) {
    const task = session.records.receipts.sourceTask
    session = clearFileSelection(session, screen === 'upload_invalid' && nodeId === 'receipt-files-cancel' ? 'upload' : screen)
    session = updateReceiptDomain(session, { sourceTask: undefined })
    if (nodeId === 'receipt-files-cancel') destination = task?.returnRoute ?? 'receipts'
  }
  if (nodeId.startsWith('receipt-batch-open:')) {
    session = updateIntake(session, { selectedBatchId: nodeId.slice('receipt-batch-open:'.length) })
    destination = 'upload_progress'
  }
  if (nodeId === 'receipt-batch-pause' || nodeId === 'receipt-batch-resume') {
    const intake = session.records.receipts.intake
    session = updateIntake(session, { batches: intake.batches.map(batch => batch.id !== intake.selectedBatchId ? batch
      : { ...batch, status: nodeId.endsWith('pause') ? 'paused' : 'complete' }) })
    destination = nodeId.endsWith('pause') ? 'upload_interrupted' : 'upload_partial'
  }
  if (nodeId === 'receipt-processing-status') destination = 'processing_delayed'
  if (nodeId === 'receipt-processing-check') {
    const receipt = receiptForScreen(screen, session)
    // The foundation handles OfficeLab; every selected-file receipt has the same bounded local outcome.
    if (receipt.status === 'Processing') session = putReceipt(session, { ...receipt, status: 'Needs review' })
    const picked = receipt.sources.find(source => source.id === receipt.sourceId)?.origin === 'picked'
    destination = picked && receipt.id === 'locked' ? 'locked_manual'
      : picked && receipt.id === 'damaged' ? 'damaged_manual' : 'receipt_review'
  }
  // Delete drops byte references, pending selections and source views owned by that receipt.
  if (nodeId === 'button_393') {
    const intake = session.records.receipts.intake
    const deleted = new Set(Object.values(session.records.receipts.byId).filter(receipt => receipt.status === 'Deleted').map(r => r.id))
    session = updateIntake(session, { fileDrafts: Object.fromEntries(Object.entries(intake.fileDrafts)
      .filter(([key]) => ![...deleted].some(id => key.endsWith(`:${id}`)))),
    sourceView: intake.sourceView && !deleted.has(intake.sourceView.receiptId) ? intake.sourceView : undefined })
    if (session.records.receipts.sourceTask && deleted.has(session.records.receipts.sourceTask.receiptId)) {
      session = updateReceiptDomain(session, { sourceTask: undefined })
    }
  }
  return { session, destination }
}
