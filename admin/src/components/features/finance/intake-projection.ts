import { financeParagraph, financeRecordRow, mapFinanceScreen, replaceFinanceBody,
  type FinanceSession } from './finance-records'
import { receiptForScreen } from './receipt-editor'
import { receiptHome } from './receipt-record'
import { fileDraft, fileScreens } from './receipt-files'
import { intakeButton, intakeText } from './receipt-source'
import type { MockNode, MockScreen } from './mock-types'

export const projectReceiptIntake = (source: MockScreen, screen: string, session: FinanceSession): MockScreen => {
  const intake = session.records.receipts.intake, task = session.records.receipts.sourceTask
  source = mapFinanceScreen(source, node => {
    if ((fileScreens.has(screen) || screen.startsWith('upload_')
      || ['receipt_processing', 'processing_delayed'].includes(screen))
      && node.props?.text === 'Processing: the original is saved; extraction is running.') return { ...node,
      props: { ...node.props, textKey: 'intakeFiles.manualReviewHelp' } }
    if (node.component === 'heading' && node.props?.level === 1) {
      if (fileScreens.has(screen) && task) return { ...node,
        props: { ...node.props, textKey: `intakeFiles.${task.mode === 'replace' ? 'replaceOriginal' : 'attachOriginal'}` } }
      if (['upload_progress', 'upload_partial', 'upload_interrupted', 'upload_valid_subset'].includes(screen)) return { ...node,
        props: { ...node.props, textKey: 'intakeFiles.filesTitle' } }
      if (['receipt_processing', 'processing_delayed'].includes(screen)) {
        const receipt = receiptForScreen(screen, session)
        return { ...node, props: { ...node.props,
          text: receipt.sources.find(item => item.id === receipt.sourceId)?.filename ?? receipt.values.reference } }
      }
    }
    return node
  })
  const batch = intake.batches.find(item => item.id === intake.selectedBatchId)
  const draft = fileDraft(session, screen === 'upload_invalid' || screen === 'upload_valid_subset' ? 'upload' : screen)
  const error = intake.fileErrors[screen]
  const errors: MockNode[] = error ? [{ id: 'receipt-file-error', component: 'alert',
    props: { variant: 'error', textKey: `intakeFiles.${error}` } }] : []
  const choiceNodes: MockNode[] = draft?.choices.map(({ source: file, error: invalid }) => ({
    id: `selected-${file.id}`, component: 'section', children: [
      financeParagraph(`selected-${file.id}-metadata`, `${file.filename}\n${file.size} B · ${file.mime}`),
      ...invalid ? [{ id: `invalid-${file.id}`, component: 'alert',
        props: { variant: 'error', textKey: `intakeFiles.${invalid}` } }] : [],
    ],
  })) ?? []
  const batches = intake.batches.map(item => financeRecordRow(`receipt-batch-open:${item.id}`,
    item.receiptIds.map(id => session.records.receipts.byId[id]?.values.reference).filter(Boolean).join(', '),
    String(item.receiptIds.length), '', item.status === 'paused' ? 'upload_interrupted' : 'upload_progress'))
  if (fileScreens.has(screen)) {
    const id = screen === 'upload' ? 'upload_2844' : screen === 'damaged_replace' ? 'upload_2997'
      : screen === 'locked_replace' ? 'upload_3001' : 'upload_3403'
    const upload: MockNode = { id, component: 'upload', props: { labelKey: 'intakeFiles.chooseFiles',
      helpKey: 'intakeFiles.fileHelp', multiple: screen === 'upload' && !task, accept: '.pdf,.png,.jpg,.jpeg' } }
    const body = [...task ? [financeParagraph('receipt-file-target',
      session.records.receipts.byId[task.receiptId]?.values.reference ?? task.receiptId),
    intakeText('receipt-file-task-help', task.mode === 'replace' ? 'replacementHelp' : 'attachmentHelp')] : [],
    upload, ...choiceNodes, ...draft?.checking ? [intakeText('receipt-file-checking', 'checking')] : [], ...errors,
    { id: 'receipt-files-actions', component: 'row', children: [
      intakeButton('receipt-files-save', task ? task.mode === 'replace' ? 'replaceOriginal' : 'attachOriginal' : 'keepFiles', screen, 'primary'),
      intakeButton('receipt-files-cancel', 'cancel', task?.returnRoute ?? 'receipts'),
    ] },
    ...screen === 'upload' && !task ? [{ id: 'receipt-file-alternatives', component: 'row', children: [
      intakeButton('receipt-files-scan', 'scanReceipt', 'scan'),
      intakeButton('receipt-files-intake', 'teamInbox', 'intake'),
      intakeButton('button_2847', 'enterManually', 'receipt_manual'),
    ] }, ...batches] : []]
    return replaceFinanceBody(mapFinanceScreen(source, node => node.props?.label === 'Back' ? { ...node,
      id: 'receipt-files-cancel', interaction: [{ type: 'navigation', targetRoute: task?.returnRoute ?? 'receipts' }] } : node), body)
  }
  if (screen === 'upload_invalid') return replaceFinanceBody(source, [
    ...choiceNodes, intakeText('receipt-files-validation-help', draft?.choices.length ? 'subsetHelp' : 'chooseFile'),
    ...draft?.choices.some(choice => !choice.error)
      ? [intakeButton('receipt-files-keep-subset', 'keepAccepted', 'upload_progress', 'primary')] : [],
    { ...intakeButton('receipt-files-correct', 'chooseAgain', 'upload'), taskDismiss: true },
    intakeButton('receipt-files-cancel', 'cancel', 'receipts'),
  ])
  if (['upload_progress', 'upload_partial', 'upload_interrupted', 'upload_valid_subset'].includes(screen)) {
    return replaceFinanceBody(source, [
    ...batch ? [intakeText('receipt-batch-retained', batch.status === 'paused' ? 'batchPaused' : 'batchRetained'),
      ...batch.receiptIds.flatMap(id => {
        const receipt = session.records.receipts.byId[id]
        return receipt?.status !== 'Deleted' && receipt ? [financeRecordRow(`receipt-open:${id}`,
          receipt.values.reference, receipt.status, '', receiptHome(id, session))] : []
      }), ...batch.rejected.flatMap((item, index) => [financeParagraph(`batch-rejected-${index}`, item.filename),
        intakeText(`batch-rejection-${index}`, item.error)])]
      : [intakeText('receipt-batch-missing', 'noBatch')],
    { id: 'receipt-batch-actions', component: 'row', children: [
      intakeButton('receipt-batch-return', 'backToReceipts', 'receipts'),
      intakeButton('receipt-batch-files', 'chooseAgain', 'upload'),
      ...batch ? [intakeButton(batch.status === 'paused' ? 'receipt-batch-resume' : 'receipt-batch-pause',
        batch.status === 'paused' ? 'resumeBatch' : 'continueLater',
        batch.status === 'paused' ? 'upload_partial' : 'upload_interrupted',
        batch.status === 'paused' ? 'primary' : 'secondary')] : [],
    ] },
    ])
  }
  const receipt = receiptForScreen(screen, session)
  if (['receipt_processing', 'processing_delayed'].includes(screen)) {
    const original = receipt.sources.find(item => item.id === receipt.sourceId)
    return replaceFinanceBody(source, [financeParagraph('receipt-processing-filename', original?.filename ?? ''),
      intakeText('receipt-processing-message', original?.origin === 'picked' ? 'manualReviewHelp' : 'processingHelp'),
      intakeButton('receipt-original-open:' + receipt.id + ':' + original?.id, 'viewOriginal', 'receipt_source'),
      { id: 'receipt-processing-actions', component: 'row', children: [
        intakeButton('receipt-processing-return', 'backToReceipts', 'receipts'),
        intakeButton('receipt-processing-status', 'checkLater', 'processing_delayed'),
        intakeButton('receipt-processing-check', 'checkOutcome', 'receipt_review', 'primary'),
      ] },
    ])
  }
  if (screen === 'intake_accepted') return replaceFinanceBody(source, [
    financeParagraph('intake-accepted-file', session.records.receipts.byId.office!.sources[0]!.filename),
    intakeText('intake-accepted-description', 'acceptedHelp'),
    intakeButton('receipt-open:office', 'openReceipt', 'receipt_review', 'primary'),
    { ...intakeButton('intake-return', 'backToIntake', 'intake'), taskDismiss: true },
  ])
  if (screen === 'intake_rejected') return replaceFinanceBody(source, [
    financeParagraph('intake-rejected-file', 'Locked_invoice.pdf'), intakeText('intake-rejected-description', 'rejectedHelp'),
    intakeButton('intake-rejected-replace', 'replaceOriginal', 'locked_replace', 'primary'),
    intakeButton('intake-rejected-manual', 'enterManually', 'locked_manual'),
    { ...intakeButton('intake-return', 'backToIntake', 'intake'), taskDismiss: true },
  ])
  return source
}
