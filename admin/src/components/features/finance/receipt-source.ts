import { appendFinanceContent, financeParagraph, financeRecordRow, mapFinanceScreen, replaceFinanceBody,
  type FinanceSession } from './finance-records'
import { receiptForScreen } from './receipt-editor'
import { receiptHome } from './receipt-record'
import { getReceipt, receiptMoney, receiptSourceAvailable, type ReceiptSource } from './receipt-model'
import { financeSourceBlob, financeSourceImage } from './finance-source-assets'
import type { MockNode, MockScreen } from './mock-types'

export const intakeButton = (id: string, key: string, route: string,
  variant: 'primary' | 'secondary' = 'secondary'): MockNode => ({
  id, component: 'button', props: { labelKey: `intakeFiles.${key}`, variant },
  interaction: [{ type: 'navigation', targetRoute: route }],
})
export const intakeText = (id: string, key: string, values?: Record<string, unknown>): MockNode => ({
  id, component: 'paragraph', props: { textKey: `intakeFiles.${key}`, textValues: values },
})
const sourcePrefixes = ['receipt_source', 'linked_receipt_source', 'evidence_view', 'readonly_source',
  'scan_single_source', 'scan_reordered_source', 'office_email_source', 'harbour_source', 'damaged_original',
  'locked_source', 'locked_ready_source', 'credit_note_source', 'credit_note_download']
export const isReceiptSourceScreen = (screen: string): boolean =>
  sourcePrefixes.some(prefix => screen.startsWith(prefix))
const images = (nodes: MockNode[]): MockNode[] => nodes.flatMap(node => [
  ...node.component === 'image' ? [node] : [], ...images(node.children ?? []),
])
export const currentReceiptSource = (session: FinanceSession, screen: string): ReceiptSource | undefined => {
  if (screen.startsWith('credit_note')) return undefined
  const receipt = receiptForScreen(screen, session)
  const view = session.records.receipts.intake.sourceView
  const sourceId = view?.receiptId === receipt.id && (screen.startsWith('receipt_source')
    || screen.startsWith('linked_receipt_source') || screen.startsWith('evidence_view'))
    ? view.sourceId : receipt.sourceId
  return receiptSourceAvailable(session, receipt.id, sourceId)
    ? receipt.sources.find(source => source.id === sourceId) : undefined
}
export type ReceiptOriginalAddress = { receiptId: string; sourceId: string; page?: number }
/** Select exact retained bytes, independently of the primary original and ambient receipt selection. */
export const selectReceiptOriginal = (session: FinanceSession, address: ReceiptOriginalAddress,
  screens: Record<string, MockScreen>): {
  filename: string; blob?: Blob; image?: string; source?: ReceiptSource; page: number; count: number
} => {
  const receipt = getReceipt(session, address.receiptId)
  const source = receiptSourceAvailable(session, address.receiptId, address.sourceId)
    ? receipt?.sources.find(item => item.id === address.sourceId) : undefined
  const page = address.page ?? 0, count = source?.pages.length ?? 1
  if (source?.origin === 'picked') return { filename: source.filename, source, page, count,
    blob: page === 0 ? source.blob : undefined }
  const pageId = source?.pages[page], fixtures: Record<string, [string, string]> = {
    'office:front': ['receipt_source', 'image_447'],
    'office-email:front': ['office_email_source', 'image_4309'],
    'harbour:front': ['harbour_source', 'image_1983'],
  }
  const fixture = source && pageId && fixtures[`${address.receiptId}:${pageId}`]
  const raw = fixture && images((screens[fixture[0]] ?? screens[`m_${fixture[0]}`])?.content ?? [])
    .find(node => node.id === fixture[1])?.props?.src
  const image = typeof raw === 'string' ? financeSourceImage(raw) : undefined
  return { filename: image ? `${address.receiptId}-${pageId}.svg` : source?.filename ?? '', source, page, count,
    image, blob: image ? financeSourceBlob(image) : undefined }
}
/** Screen adapter over the one explicit source selector; missing identities never fall back to the primary file. */
export const receiptOriginal = (session: FinanceSession, screen: string, screens: Record<string, MockScreen>) => {
  const receipt = receiptForScreen(screen, session), view = session.records.receipts.intake.sourceView
  const source = currentReceiptSource(session, screen)
  return selectReceiptOriginal(session, { receiptId: receipt.id, sourceId: source?.id ?? '',
    page: view?.receiptId === receipt.id && view.sourceId === source?.id && view.page !== undefined ? view.page
      : screen.replace(/_download$/, '').endsWith('_2') ? 1 : 0 }, screens)
}
const sourceDoorway = (receiptId: string, source: ReceiptSource): MockNode => ({
  ...intakeButton(`receipt-original-open:${receiptId}:${source.id}`, 'viewOriginal', 'receipt_source'),
  props: { label: source.filename, variant: 'secondary' },
})
/** Each side is a committed document and its own active source, never fixed comparison artwork. */
const comparisonSource = (session: FinanceSession, receiptId: string,
  screens: Record<string, MockScreen>): MockNode[] => {
  const receipt = getReceipt(session, receiptId)
  if (!receipt || receipt.status === 'Deleted') return [intakeText(`compare-missing-${receiptId}`, 'originalMissing')]
  const source = receipt.sources.find(item => item.id === receipt.sourceId)
  const original = selectReceiptOriginal(session, { receiptId, sourceId: source?.id ?? '' }, screens)
  return [financeParagraph(`compare-facts-${receiptId}`, `${receipt.values.supplier} · ${receipt.values.reference}`
    + ` · ${receipt.values.date} · ${receiptMoney(receipt.values.total, receipt.values.currency)}`),
  ...source ? [financeParagraph(`compare-file-${receiptId}`, source.filename)] : [],
  ...original.image ? [{ id: `compare-image-${receiptId}`, component: 'image', props: {
    src: original.image, alt: source?.filename, ratio: '6:7' } }] : [],
  ...!original.blob ? [intakeText(`compare-unavailable-${receiptId}`, 'originalMissing')] : [],
  ...source ? [intakeButton(`receipt-original-open:${receiptId}:${source.id}`, 'viewOriginal', 'receipt_source'),
    ...original.blob ? [intakeButton(`receipt-original-download:${receiptId}:${source.id}`, 'downloadOriginal', 'receipt_source')] : []]
    : [],
  ...receipt.sources.filter(item => item.id !== source?.id).map(item => sourceDoorway(receiptId, item))]
}
const detailScreens = new Set(['receipt_review', 'receipt_edit_ready', 'linked_receipt_edit', 'receipt_saved',
  'receipt_ready_linked', 'receipt_ready_unlinked', 'receipt_ready', 'receipt_fx', 'receipt_fx_ready',
  'receipt_jpy', 'receipt_jpy_ready', 'receipt_kwd', 'receipt_kwd_ready', 'internet_review', 'internet_ready',
  'damaged_manual', 'damaged_review', 'damaged_ready', 'locked_manual', 'locked_manual_review', 'locked_manual_ready',
  'locked_review', 'locked_ready', 'office_email_review', 'office_email_ready', 'receipt_history', 'receipt_duplicate'])
export const projectReceiptSources = (source: MockScreen, screen: string, session: FinanceSession,
  screens: Record<string, MockScreen>): MockScreen => {
  const receipt = receiptForScreen(screen, session), intake = session.records.receipts.intake
  if (screen === 'duplicate_compare') return mapFinanceScreen(source, node => {
    const id = ({ section_471: 'office', section_475: 'office-email' } as Record<string, string>)[node.id]
    return id ? { ...node, children: comparisonSource(session, id, screens) } : node
  })
  if (screen === 'credit_note_source') return appendFinanceContent(mapFinanceScreen(source,
    node => node.id === 'button_2966' ? null : node), [intakeText('receipt-original-missing', 'originalMissing')])
  if (isReceiptSourceScreen(screen)) {
    const original = receiptOriginal(session, screen, screens)
    const readonly = screen.startsWith('readonly_'), credit = screen.startsWith('credit_note')
    const view = intake.sourceView
    const returnRoute = readonly ? 'permission_readonly' : credit ? 'credit_note_source'
      : screen.startsWith('evidence_view_new') ? 'new_transaction_evidence'
        : screen.startsWith('evidence_view') ? 'transaction_evidence'
          : view?.receiptId === receipt.id ? view.returnRoute : receiptHome(receipt.id, session)
    const origin = screen.replace(/_download$/, '').replace(/_2$/, '')
    const root = ['receipt_source', 'linked_receipt_source', 'evidence_view_edit', 'evidence_view_new', 'readonly_source']
      .includes(origin) ? origin : 'receipt_source'
    const body = [financeParagraph('receipt-original-filename', original.filename),
      ...original.source?.origin !== 'picked' && original.page < original.count
        ? [intakeText('receipt-original-position', 'page', {
        page: original.page + 1, count: original.count })] : [],
      ...original.image ? [{ id: 'receipt-original-image', component: 'image', props: {
        src: original.image, alt: original.filename, ratio: '6:7' } }] : [],
      ...original.blob ? [intakeButton('receipt-original-view', 'viewOriginal', screen),
        intakeButton('receipt-original-download', 'downloadOriginal', screen)]
        : [intakeText('receipt-original-missing', 'originalMissing')],
      ...original.page > 0 ? [intakeButton('receipt-original-previous', 'previousPage', root)] : [],
      ...original.page + 1 < original.count ? [intakeButton('receipt-original-next', 'nextPage', `${root}_2`)] : [],
      ...!readonly && !credit && receipt.status !== 'Deleted'
        ? [intakeButton('receipt-original-replace', 'replaceOriginal', 'upload')] : [],
      intakeButton('receipt-original-return', 'returnToDetails', returnRoute)]
    return replaceFinanceBody(mapFinanceScreen(source, node => {
      if (node.props?.label === 'Back') return { ...node,
        interaction: [{ type: 'navigation', targetRoute: returnRoute }] }
      if (original.filename && node.component === 'heading' && node.props?.level === 1) return { ...node,
        props: { ...node.props, text: original.filename, textKey: undefined } }
      if (node.interaction) return { ...node, interaction: node.interaction.map(action =>
        action.stateKey === 'finance_context' ? { ...action, value: original.filename || receipt.values.reference } : action) }
      return node
    }), body)
  }
  const evidence = screen === 'transaction_evidence' || screen === 'new_transaction_evidence'
  const owner = evidence ? receiptForScreen(screen.startsWith('new_') ? 'evidence_view_new' : 'evidence_view_edit', session) : receipt
  if (detailScreens.has(screen) || evidence) {
    if (owner.status === 'Deleted') return source
    const originals = owner.sources
    const active = originals.find(item => item.id === owner.sourceId)
    let activeDoorway = false
    source = mapFinanceScreen(source, node => {
      if (active?.origin === 'picked' && ['paragraph_3063', 'paragraph_2976'].includes(node.id)) return {
        ...node, props: { ...node.props, textKey: 'intakeFiles.manualReviewHelp' },
      }
      if (active?.origin === 'picked' && node.id === 'paragraph_3917') return {
        ...node, props: { ...node.props, text: active.filename },
      }
      if (node.id === 'section_284' && (active?.origin === 'picked' || owner.id !== 'office')) {
        activeDoorway = Boolean(active)
        return { ...node, props: {}, children: active ? [financeParagraph('receipt-current-file', active.filename),
          intakeButton(`receipt-original-open:${owner.id}:${active.id}`, 'viewOriginal', 'receipt_source')]
          : [intakeText('receipt-current-file-missing', 'originalMissing')] }
      }
      if (evidence && node.component === 'heading' && node.props?.level === 1) return { ...node,
        props: { ...node.props, textKey: 'intakeFiles.receiptEvidence' } }
      if (evidence && node.id === 'paragraph_3384') return { ...node, props: { ...node.props,
        textKey: `intakeFiles.${screen.startsWith('new_') ? 'draftEvidenceHelp' : 'evidenceHelp'}` } }
      if (evidence && node.id === 'section_3390') return { ...financeRecordRow(node.id,
        active?.filename ?? owner.values.reference, owner.status,
        receiptMoney(owner.values.total, owner.values.currency),
        screen.startsWith('new_') ? 'evidence_view_new' : 'evidence_view_edit'), visibility: node.visibility }
      return node
    })
    return appendFinanceContent(source, [
      ...originals.some(item => item.id === owner.sourceId && item.origin === 'picked')
        ? [intakeText('receipt-picked-review-help', 'manualReviewHelp')] : [],
      ...originals.filter(item => item.id !== owner.sourceId || !evidence && !activeDoorway)
        .map(item => sourceDoorway(owner.id, item)),
      ...!originals.length ? [intakeText('receipt-original-none', 'originalMissing')] : [],
      ...!evidence ? [intakeButton('receipt-original-attach', 'attachOriginal', 'upload')] : [],
    ])
  }
  return source
}
