import { appendFinanceContent, mapFinanceScreen, type FinanceCommand, type FinanceSession,
  type FinanceTransition } from './finance-records'
import { getReceipt, putReceipt, updateReceiptDomain, receiptMoney, currencyCode } from './receipt-model'
import { updateCollections } from './collection-model'
import type { MockScreen } from './mock-types'

/** The competing draft is authored; latest always reads the canonical receipt. */
export const reduceCollectionTags = (command: FinanceCommand, result: FinanceTransition): FinanceTransition => {
  if (command.screen !== 'eurotrain_conflict' || !['button_3491', 'button_3492'].includes(command.nodeId ?? '')) return result
  let { session } = result
  const receipt = getReceipt(session, 'eurotrain')
  if (!receipt || receipt.status === 'Deleted') return { session, destination: 'receipts' }
  if (session.records.receipts.conflicts.eurotrain?.status === 'resolved') return { session, destination: 'receipt_fx' }
  const choice = command.nodeId === 'button_3492' ? 'latest' : 'mine'
  const tags = choice === 'mine' ? 'Travel' : receipt.values.tags
  session = putReceipt(session, { ...receipt, values: { ...receipt.values, tags }, revision: receipt.revision + 1,
    history: [{ title: 'Tags saved', text: tags }, ...receipt.history] })
  session = updateReceiptDomain(session, { conflicts: { ...session.records.receipts.conflicts,
    eurotrain: { field: 'tags', status: 'resolved' } },
    drafts: Object.fromEntries(Object.entries(session.records.receipts.drafts).map(([id, draft]) =>
      [id, id === receipt.id ? { ...draft, values: { ...draft.values, tags } } : draft])),
  })
  session = updateCollections(session, { tagDecision: {
    receiptId: receipt.id, choice, revision: receipt.revision + 1,
  } })
  return { session, destination: choice === 'latest' ? 'eurotrain_latest' : 'receipt_fx' }
}
export const projectCollectionTags = (source: MockScreen, id: string, session: FinanceSession): MockScreen => {
  const receipt = getReceipt(session, 'eurotrain')
  if (!receipt) return source
  const latest = receipt.values.tags
  let screen = mapFinanceScreen(source, node => {
    if (node.pane) return node
    if (id === 'eurotrain_conflict' && node.id === 'table_3490') return { ...node, props: { ...node.props, rows: [
      { c0: 'Amount', c1: '€49.00 EUR',
        c2: `${receiptMoney(receipt.values.total, receipt.values.currency)} ${currencyCode(receipt.values.currency)}` },
      { c0: 'Tags', c1: 'Travel', c2: latest },
    ] } }
    if (id === 'eurotrain_latest' && node.id === 'paragraph_3494') return { ...node, props: {
      textKey: 'collections.tagsRetained', textValues: { reference: receipt.values.reference, tags: latest },
    } }
    if (id === 'bulk_result' && node.id === 'button_556'
      && !session.records.receipts.bulkResult?.unchanged.includes('eurotrain')) return null
    return node
  })
  if (['receipt_fx', 'receipt_fx_ready'].includes(id)) screen = appendFinanceContent(screen, [{
    id: 'collection-receipt-tags', component: 'paragraph',
    props: { textKey: 'collections.tags', textValues: { tags: latest } },
  }])
  return screen
}
