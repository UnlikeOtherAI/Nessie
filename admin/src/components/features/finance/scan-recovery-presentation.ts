import { mapFinanceScreen, type FinanceSession } from './finance-records'
import { receiptForScreen } from './receipt-editor'
import { receiptMoney } from './receipt-model'
import type { MockNode, MockScreen } from './mock-types'

const summaries: Record<string, string> = {
  damaged_saved: 'paragraph_2986', damaged_review: 'paragraph_2990', damaged_ready: 'paragraph_2994',
  locked_manual_review: 'paragraph_3073', locked_manual_ready: 'paragraph_3078', locked_ready: 'paragraph_3017',
}
const editors: Record<string, string> = {
  damaged_manual: 'stack_10944', locked_manual: 'stack_11318', locked_review: 'stack_11063',
}
const captureBodies: Record<string, string> = {
  scan_pages: 'stack_11097', scan_one_page: 'stack_11131', scan_reordered: 'stack_11148',
}

/** One bounded captured-page list. Actions remain the original commands on the affected page. */
const capturedPages = (screen: string, children: MockNode[], session: FinanceSession): MockNode[] => {
  const find = (id: string) => children.find(node => node.id === id)!
  const original = screen === 'scan_pages'
  const pages = screen === 'scan_one_page' ? ['front'] : screen === 'scan_reordered' ? ['items', 'front']
    : session.records.receipts.captureDraft ?? ['front', 'items']
  const pageActions = ['button_3022', 'button_3023', 'button_3024']
  const rows = pages.map((id, index) => ({
    id, position: String(index + 1), page: id === 'front' ? 'Receipt front' : 'Item detail',
    details: id === 'front' ? 'Total and supplier' : 'Continuation',
    actions: original && id !== 'front' ? pageActions.map(find) : [],
  }))
  const table: MockNode = { id: 'scan-captured-pages', component: 'table',
    presentation: { kind: 'table', stack: true },
    props: { columns: [
      { key: 'position', labelKey: 'scanRecovery.position' },
      { key: 'page', labelKey: 'scanRecovery.page' },
      { key: 'details', labelKey: 'list.details' },
      ...original ? [{ key: 'actions', labelKey: 'scanRecovery.actions', nodes: true }] : [],
    ], rows, rowKey: 'id' } }
  return [children[0]!, table, ...children.slice(1)
    .filter(node => node.id !== 'table_3021' && !pageActions.includes(node.id))]
}

const receiptFacts = (node: MockNode, screen: string, session: FinanceSession): MockNode => {
  const receipt = receiptForScreen(screen, session), values = receipt.values
  const fact = (key: string, value: string) => ({ labelKey: `scanRecovery.${key}`, c1: value })
  return { id: node.id, component: 'section', children: [{
    id: `${node.id}-facts`, component: 'table',
    presentation: { kind: 'facts', label: 'c0', value: 'c1', numericRows: [3, 4, 5] },
    props: { columns: [], rows: [
      fact('supplier', values.supplier), fact('reference', values.reference), fact('date', values.date),
      fact('net', receiptMoney(values.net, values.currency)), fact('tax', receiptMoney(values.tax, values.currency)),
      fact('total', `${receiptMoney(values.total, values.currency)} ${values.currency.slice(0, 3)}`),
      fact('category', values.category), ...values.due ? [fact('due', values.due)] : [],
      fact('source', receipt.sources.find(source => source.id === receipt.sourceId)?.filename ?? '—'),
      { labelKey: 'scanRecovery.transaction', valueKey: `scanRecovery.${receipt.movementId ? 'linked' : 'unlinked'}` },
    ] },
  }, ...receipt.id === 'locked' && receipt.reviewMethod === 'manual'
    && !receipt.sources.some(source => source.id === receipt.sourceId && source.origin === 'picked')
    ? [{ id: `${node.id}-paper`, component: 'paragraph', props: { textKey: 'scanRecovery.paperReview' } }] : []] }
}

/** Composition only: consume committed receipts and existing drafts, never reinterpret customer prose. */
export const projectScanRecovery = (source: MockScreen, screen: string, session: FinanceSession): MockScreen =>
  mapFinanceScreen(source, node => {
    if (node.pane) return node
    if (node.id === summaries[screen]) return receiptFacts(node, screen, session)
    if (screen === 'damaged_processing' && node.id === 'paragraph_3496') return {
      id: node.id, component: 'paragraph', props: { textKey: 'scanRecovery.currentSource', textValues: {
        filename: receiptForScreen(screen, session).sources.find(source => source.id
          === receiptForScreen(screen, session).sourceId)?.filename ?? '',
      } },
    }
    if (screen === 'locked_processing') {
      const receipt = receiptForScreen(screen, session)
      const source = receipt.sources.find(item => item.id === receipt.sourceId)
      if (node.id === 'paragraph_3005' && source?.origin === 'picked') return { ...node,
        props: { textKey: 'scanRecovery.replacementSource', textValues: {
          filename: source.filename, original: receipt.sources[0]?.filename ?? '',
        } },
      }
      if (node.id === 'button_3006' && source?.origin === 'picked') return { ...node,
        props: { ...node.props, labelKey: 'intakeFiles.enterManually' },
        interaction: [{ type: 'navigation', targetRoute: 'locked_manual' }],
      }
    }
    if (node.id === editors[screen]) {
      const children = node.children ?? [], fields = children.filter(child => ['input', 'select'].includes(child.component))
      let inserted = false
      const grouped = children.flatMap(child => {
        if (!fields.includes(child)) return [child]
        if (inserted) return []
        inserted = true
        return [{ id: `${screen}-fields`, component: 'grid', props: { columns: 2 }, children: fields }]
      })
      if (screen === 'locked_review') {
        const status = grouped.find(child => child.component === 'badge')
        if (status) return { ...node, children: [status, ...grouped.filter(child => child !== status)] }
      }
      return { ...node, children: grouped }
    }
    if (node.id === captureBodies[screen]) return {
      ...node, children: capturedPages(screen, node.children ?? [], session),
    }
    if (['damaged_replace', 'locked_replace'].includes(screen)) {
      if (node.id === 'receipt-files-cancel') return { ...node, taskDismiss: true }
      const error = session.records.receipts.intake.fileErrors[screen]
      if (node.component === 'upload' && error) return { ...node, props: { ...node.props, errorKey: `intakeFiles.${error}` } }
      if (node.id === 'receipt-file-error' && error) return null
    }
    return node
  })
