import { financeField, type FinanceCommand, type FinanceSession, type FinanceTransition } from './finance-records'
import { getReceipt, putReceipt, updateReceiptDomain, type ReceiptRecord } from './receipt-model'

const selection: Record<string, string> = { checkbox_543: 'office', checkbox_544: 'harbour', checkbox_545: 'eurotrain' }
export const selectedReceiptIds = (session: FinanceSession): string[] => Object.entries(selection)
  .filter(([checkbox, id]) => financeField(session, 'receipt_bulk', checkbox, 'true') === 'true'
    && getReceipt(session, id)?.status !== 'Deleted').map(([, id]) => id)
export const receiptMatchesFilter = (receipt: ReceiptRecord, session: FinanceSession): boolean => {
  const filter = session.records.receipts.filter
  if (!filter) return true
  const values = receipt.values
  const all = (value: string) => !value || ['All', 'Any', 'All types', 'All sources', 'All currencies',
    'All categories', 'Any category'].includes(value)
  const source = receipt.sourceId?.startsWith('office-capture-') ? 'Scan'
    : receipt.id === 'office-email' ? 'Email' : receipt.id.startsWith('manual-') ? 'Manual entry' : 'Upload'
  return (!filter.supplier || values.supplier.toLocaleLowerCase('en-GB').includes(filter.supplier.toLocaleLowerCase('en-GB')))
    && (!filter.from || values.date >= filter.from) && (!filter.to || values.date <= filter.to)
    && (all(filter.type) || values.type === filter.type)
    && (all(filter.currency) || values.currency.startsWith(filter.currency))
    && (all(filter.category) || values.category === filter.category) && (all(filter.source) || source === filter.source)
}
export const reduceReceiptCollections = (command: FinanceCommand, transition: FinanceTransition): FinanceTransition => {
  let { session, destination } = transition
  const { nodeId = '', screen } = command
  if (nodeId === 'button_548') session = { ...session, fields: { ...session.fields,
    ...Object.fromEntries(Object.keys(selection).map(id => [`receipt_bulk:${id}`, 'false'])) } }
  if (nodeId === 'button_552') {
    const ids = selectedReceiptIds(session)
    const category = financeField(session, screen, 'select_551', 'Office supplies')
    if (!ids.length) return { destination: 'receipt_bulk', session: updateReceiptDomain(session,
      { errors: { checkbox_543: 'choice' } }) }
    const updated: string[] = [], unchanged: string[] = []
    for (const id of ids) {
      if (id === 'eurotrain') { unchanged.push(id); continue }
      const receipt = getReceipt(session, id)!
      session = putReceipt(session, { ...receipt, values: { ...receipt.values, category },
        revision: receipt.revision + (receipt.values.category === category ? 0 : 1),
        history: receipt.values.category === category ? receipt.history
          : [{ title: 'Category saved', text: `${receipt.values.category} → ${category}` }, ...receipt.history] })
      updated.push(id)
    }
    session = updateReceiptDomain(session, { bulkResult: { updated, unchanged, category }, errors: {} })
    session = { ...session, fields: { ...session.fields,
      ...Object.fromEntries(Object.keys(selection).map(id => [`receipt_bulk:${id}`, 'false'])) } }
  }
  if (nodeId === 'button_546') {
    const ids = selectedReceiptIds(session)
    if (!ids.length) return { session: updateReceiptDomain(session, { errors: { checkbox_543: 'choice' } }),
      destination: 'receipt_bulk' }
    session = { ...session, state: { ...session.state, finance_context: ids.map(id => {
      const receipt = getReceipt(session, id)!
      return `${receipt.values.supplier} · ${receipt.values.reference}`
    }).join('; '), finance_task: `Review the ${ids.length} selected receipts.` } }
  }
  if (nodeId === 'button_73') {
    const fields = { supplier: 'input_65', from: 'input_66', to: 'input_67', type: 'select_69', source: 'select_70',
      currency: 'select_71', category: 'select_72' }
    const defaults: Record<string, string> = { supplier: 'OfficeLab', from: '2026-11-01', to: '2026-11-30',
      type: 'All', source: 'All', currency: 'All', category: 'All' }
    const filter = Object.fromEntries(Object.entries(fields).map(([key, id]) =>
      [key, financeField(session, screen, id, defaults[key])])) as NonNullable<FinanceSession['records']['receipts']['filter']>
    if (filter.from && filter.to && filter.from > filter.to) return { destination: screen,
      session: updateReceiptDomain(session, { errors: { input_67: 'date' } }) }
    session = updateReceiptDomain(session, { filter, errors: {} })
  }
  if (nodeId === 'button_74' || nodeId === 'button_78') session = updateReceiptDomain(session, { filter: undefined, errors: {} })
  return { session, destination }
}
