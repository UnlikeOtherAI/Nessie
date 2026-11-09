import { financeRecordNodes } from './finance-collections'
import { mapFinanceScreen, replaceFinanceBody, type FinanceSession } from './finance-records'
import { visibleNode, type MockNode, type MockScreen } from './mock-types'

type SourceTask = { kind: 'dialog'; home: string; dismissId?: string; review: string }
const task = (home: string, dismissId?: string): SourceTask => ({ kind: 'dialog', home, dismissId, review: 'L07' })

/** Authored addresses remain reachable; only their presentation changes. */
export const sourceEvidenceTasks: Readonly<Record<string, SourceTask>> = {
  credit_note_download: task('credit_note_source'),
  receipt_source_download: task('receipt_source'), receipt_source_2_download: task('receipt_source_2'),
  linked_receipt_source_download: task('linked_receipt_source'),
  linked_receipt_source_2_download: task('linked_receipt_source_2'),
  evidence_view_edit_download: task('evidence_view_edit'), evidence_view_edit_2_download: task('evidence_view_edit_2'),
  evidence_view_new_download: task('evidence_view_new'), evidence_view_new_2_download: task('evidence_view_new_2'),
  transaction_evidence_attach: task('transaction_evidence'), new_transaction_evidence_attach: task('new_transaction_evidence'),
  transaction_evidence_pick: task('transaction_evidence', 'button_3401'),
  new_transaction_evidence_pick: task('new_transaction_evidence', 'button_3401'),
  transaction_evidence_unlinked: task('transaction_evidence'), new_transaction_evidence_unlinked: task('new_transaction_evidence'),
}
const viewers = new Set(['receipt_source', 'receipt_source_2', 'linked_receipt_source', 'linked_receipt_source_2',
  'evidence_view_edit', 'evidence_view_edit_2', 'evidence_view_new', 'evidence_view_new_2', 'credit_note_source'])
const descendants = (nodes: MockNode[]): MockNode[] => nodes.flatMap(node => node.pane ? []
  : [node, ...descendants(node.children ?? [])])
const text = (id: string, key: string): MockNode => ({ id, component: 'paragraph', props: { textKey: `sourceEvidence.${key}` } })

/** Compose one evidence family at the existing record seam; commands and byte ownership are unchanged. */
export const projectSourceEvidence = (source: MockScreen, id: string, session: FinanceSession): MockScreen => {
  if (Object.hasOwn(sourceEvidenceTasks, id) && id.endsWith('_download')) {
    const available = descendants(source.content).some(node => node.id === 'receipt-original-download')
    const returnRoute = id.replace(/_download$/, '') === 'credit_note' ? 'credit_note_source' : id.replace(/_download$/, '')
    const body = descendants(source.content).filter(node => ['receipt-original-position', 'receipt-original-missing', 'receipt-original-previous',
      'receipt-original-view', 'receipt-original-download', 'receipt-original-return'].includes(node.id)).map(node =>
      node.id === 'receipt-original-return' ? { ...node, taskDismiss: true,
        props: { ...node.props, labelKey: 'sourceEvidence.returnOriginal' },
        interaction: [{ type: 'navigation' as const, targetRoute: returnRoute }] } : node)
    return replaceFinanceBody(mapFinanceScreen(source, node => node.props?.label === 'Back' ? { ...node,
      interaction: [{ type: 'navigation', targetRoute: returnRoute }] } : node), [
      ...available ? [text('source-evidence-ready', 'originalReady')] : [], ...body,
    ])
  }
  if (id === 'transaction_evidence_attach' || id === 'new_transaction_evidence_attach') {
    return mapFinanceScreen(source, node => node.id === 'receipt-files-cancel' ? { ...node, taskDismiss: true } : node)
  }
  if (id === 'transaction_evidence_unlinked' || id === 'new_transaction_evidence_unlinked') {
    const actions = descendants(source.content.slice(2)).filter(node => node.component === 'button')
    return replaceFinanceBody(source, [text('source-evidence-unlinked', id.startsWith('new_') ? 'draftUnlinked' : 'unlinked'), ...actions])
  }
  if (id !== 'transaction_evidence' && id !== 'new_transaction_evidence') return source
  const records = financeRecordNodes(source, session.state)
  const body = descendants(source.content.slice(2)).filter(node => visibleNode(node, session.state))
  const actions = body.filter(node => node.component === 'button')
  return replaceFinanceBody(source, [
    { id: 'source-evidence-help', component: 'paragraph', props: {
      textKey: `intakeFiles.${id.startsWith('new_') ? 'draftEvidenceHelp' : 'evidenceHelp'}` } },
    ...records, ...!records.length ? [text('source-evidence-empty', id.startsWith('new_') ? 'noDraftEvidence' : 'noEvidence')] : [],
    ...body.filter(node => node.id === 'receipt-picked-review-help'),
    { id: 'source-evidence-actions', component: 'row', children: actions },
  ])
}

/** Reuse PageBody/PageFooter and MockNodes; file paging is never record pagination. */
export const sourceEvidenceLayout = (id: string, nodes: MockNode[]): { body: MockNode[]; footer: MockNode[] } => {
  if (!viewers.has(id)) return { body: nodes, footer: [] }
  const controls: MockNode[] = [], position: MockNode[] = []
  const visit = (items: MockNode[]): MockNode[] => items.flatMap(node => {
    if (node.id === 'receipt-original-filename') return [] // Already the shared header's title.
    if (node.id === 'receipt-original-position') { position.push(node); return [] }
    if (node.component === 'button') { controls.push(node); return [] }
    return [{ ...node, ...node.children ? { children: visit(node.children) } : {} }]
  })
  const body = visit(nodes)
  return { body, footer: [...position, { id: 'source-evidence-footer-actions', component: 'row', children: controls }] }
}
