import { selectSupplier, settlements, type Supplier } from './business-model'
import { financeButton, financeMoney, financeRecordRow, mapFinanceScreen, replaceFinanceBody,
  type FinanceSession } from './finance-records'
import { receiptDraftValues, receiptFields } from './receipt-editor'
import { receiptHome } from './receipt-record'
import { currencyCode, receiptMoney } from './receipt-model'
import { supplierRouteId } from './supplier-record'
import { supplierCurrencyChoices, supplierDocuments, supplierDocumentTotals, supplierTaxChoices,
  supplierTotalAmount, supplierDefaults, supplierAliases } from './supplier-joins'
import { selectFinanceCategories } from './settings-model'
import { visibleNode, type MockNode, type MockScreen } from './mock-types'

const all = (nodes: MockNode[], session: FinanceSession): MockNode[] => nodes.flatMap(node =>
  node.pane || !visibleNode(node, session.state) ? [] : [node, ...all(node.children ?? [], session)])
const controls = (screen: MockScreen, session: FinanceSession) =>
  all(screen.content.find(node => node.component === 'split')?.children?.[0]?.children
    ?? screen.content.slice(2), session).filter(node => ['button', 'input', 'select'].includes(node.component)
      && !node.interaction?.some(action => action.stateKey === 'finance_task') && node.props?.variant !== 'link')
const action = (id: string, key: string, route: string): MockNode => ({ ...financeButton(id, key, route),
  props: { label: key, labelKey: `supplierJoins.${key}`, variant: 'secondary' } })
const facts = (id: string, rows: Record<string, string>[]): MockNode => ({ id, component: 'table',
  presentation: { kind: 'facts', label: 'c0', value: 'c1' }, props: {
  columns: [{ key: 'c0', label: 'Field' }, { key: 'c1', label: 'Value' }], rows,
} })
const totalText = (session: FinanceSession, id: string) => Object.entries(supplierDocumentTotals(session, id))
  .map(([currency, minor]) => minor === undefined ? `— ${currency}`
    : `${financeMoney(supplierTotalAmount(minor, currency), currency)} ${currency}`).join(' · ')
const supplierSummary = (session: FinanceSession, supplier: Supplier, picker: boolean): string => [
  ...picker ? [supplier.taxNumber, supplier.email, supplier.address] : [],
  `${supplierDefaults(session, supplier.id)?.category || '—'} · ${supplier.currency}`,
  ...supplierAliases(session, supplier.id).map(alias => alias.name),
].filter(Boolean).join(' · ')
const documentRows = (session: FinanceSession, owner: string): MockNode[] => {
  const rows = supplierDocuments(session, owner).map(receipt => financeRecordRow(`receipt-open:${receipt.id}`,
    `${receipt.values.supplier} · ${receipt.values.reference}`,
    `${receipt.values.date} · ${receipt.values.category} · ${receipt.values.type} · ${receipt.status}`,
    `${receiptMoney(receipt.values.type === 'Credit note' && receipt.values.total.trim()
      ? `-${receipt.values.total}` : receipt.values.total, receipt.values.currency)} ${currencyCode(receipt.values.currency)}`,
    receiptHome(receipt.id, session)))
  for (const doc of Object.values(session.records.business.supplierObligations).filter(item => item.kind === 'credit'
    && selectSupplier(session, item.supplierId)?.id === selectSupplier(session, owner)?.id)) rows.push(financeRecordRow(
    'business-office-credit', `${selectSupplier(session, doc.supplierId)?.name} · ${doc.reference}`, 'Credit note',
    financeMoney(doc.totalMinor / 100, doc.currency), 'credit_note'))
  return rows
}

export const projectSupplierJoins = (source: MockScreen, id: string,
  session: FinanceSession): MockScreen | undefined => {
  const b = session.records.business
  if (id === 'supplier_new') return mapFinanceScreen(source, node => {
    const invalid = b.error === 'supplier' && node.id === (b.supplierDraft.name.trim() ? 'input_1108' : 'input_1106')
    return ['input_1106', 'input_1108'].includes(node.id) ? { ...node, props: { ...node.props,
      errorKey: invalid ? `supplierLayout.${node.id === 'input_1106' ? 'nameRequired' : 'emailInvalid'}` : undefined } } : node
  })
  if (['suppliers', 'suppliers_page_2', 'suppliers_no_matches', 'supplier_picker'].includes(id)) {
    const picker = id === 'supplier_picker'
    const query = String(session.fields['supplier_picker:input_1113'] ?? '').trim().toLocaleLowerCase('en-GB')
    const suppliers = Object.values(b.suppliers).filter(item => !item.mergedInto
      && (item.id !== 'office-duplicate' || b.suppliers.office?.mergedInto || picker)
      && (!picker || [item.name, item.taxNumber, item.email, item.address,
        ...supplierAliases(session, item.id).map(alias => alias.name)].join(' ').toLocaleLowerCase('en-GB').includes(query)))
    const rows = suppliers.map(item => financeRecordRow(
      `${picker ? 'business-pick-supplier-' : 'business-supplier-'}${item.id}`, item.name,
      supplierSummary(session, item, picker),
      item.id === 'power' ? `${financeMoney(settlements(session, 'sp224').due / 100)} due`
        : totalText(session, item.id), picker ? b.supplierPicker?.returnRoute ?? 'receipt_review'
          : item.id === 'power' ? 'supplier_power' : item.id === 'eurotrain' ? 'supplier_eurotrain'
            : item.id === 'cafe' ? 'supplier_cafe' : 'supplier'))
    const explanation = id === 'suppliers' ? all(source.content, session).find(node => node.id === 'paragraph_2435') : undefined
    return replaceFinanceBody(source, [...controls(source, session).filter(node => node.id !== 'button_2292'),
      ...explanation ? [{ ...explanation, props: { textKey: 'supplierLayout.documentTotals' } }] : [],
      { id: 'business-suppliers', component: 'section',
      layout: { separators: 'between' }, children: rows },
    ...picker && !suppliers.length ? [{ id: 'supplier-no-matches', component: 'paragraph',
      props: { textKey: 'noMatches' } }] : [],
    ...picker && query ? [action('supplier-clear-search', 'clearSearch', 'supplier_picker')] : []])
  }
  if (['supplier', 'supplier_power', 'supplier_cafe', 'supplier_eurotrain'].includes(id)) {
    const owner = supplierRouteId(id, session), record = selectSupplier(session, owner)
    if (!record) return source
    const total = totalText(session, owner)
    const rows = [facts('business-supplier-profile', [
      { c0: 'Supplier name', c1: record.name }, { c0: 'Tax number', c1: record.taxNumber },
      { c0: 'Billing email', c1: record.email }, { c0: 'Address', c1: record.address },
      { c0: 'Suggested category', c1: supplierDefaults(session, owner)?.category || '—' },
      { c0: 'Expected currency', c1: record.currency },
      { c0: 'Suggested tax treatment', c1: record.tax },
      ...total ? [{ c0: 'Document total', c1: total }] : [],
    ]), ...documentRows(session, owner)]
    for (const doc of Object.values(b.supplierObligations).filter(item => item.kind === 'bill'
      && selectSupplier(session, item.supplierId)?.id === record.id)) rows.push(financeRecordRow(
      'business-power-bill', doc.reference, record.name,
      `${financeMoney(settlements(session, doc.id).due / 100, doc.currency)} due`, 'supplier_bill'))
    const actions = controls(source, session).filter(node => node.id !== 'button_1104'
      || ['office', 'office-duplicate'].includes(owner) && !b.suppliers.office?.mergedInto
        && !b.suppliers['office-duplicate']?.mergedInto)
    if (!actions.some(node => node.id === 'button_1103')) {
      actions.push(action('button_1103', 'editSupplier', 'supplier_new'))
    }
    const aliases = supplierAliases(session, owner)
    if (aliases.length) rows.push({ id: 'supplier-aliases', component: 'paragraph',
      props: { textKey: 'supplierJoins.aliases', textValues: { names: aliases.map(item => item.name).join(', ') } } })
    return replaceFinanceBody(source, [...rows, ...actions,
      action('business-supplier-defaults', 'supplierDefaults', 'supplier_defaults')])
  }
  if (id === 'supplier_defaults') return mapFinanceScreen(source, node => {
    if (node.id === 'select_1122') return { ...node, props: { ...node.props,
      options: selectFinanceCategories(session).filter(category => category.kind === 'Expense')
        .map(category => ({ value: category.id, label: category.name })) } }
    if (node.id === 'select_1123') return { ...node, props: { ...node.props, options: supplierCurrencyChoices } }
    return node
  })
  if (['supplier_merge', 'supplier_merge_confirm'].includes(id)) {
    const merge = b.supplierMerge ?? { sourceId: 'office-duplicate', targetId: 'office' }
    const target = b.suppliers[merge.targetId], from = b.suppliers[merge.sourceId]
    const actions = controls(source, session).map(node => node.id === 'select_1130' ? { ...node, props: {
      ...node.props, labelKey: 'supplierJoins.retainSupplier', value: merge.targetId,
      options: ['office', 'office-duplicate'].map(value => ({ value, label: b.suppliers[value]!.name })),
    } } : node)
    const receipts = [...documentRows(session, merge.targetId), ...documentRows(session, merge.sourceId)]
    return replaceFinanceBody(source, [{ id: 'supplier-merge-help', component: 'paragraph',
      props: { textKey: 'supplierLayout.mergeHelp' } }, facts('supplier-merge-owners', [
      { c0: 'From', c1: from?.name ?? '' }, { c0: 'Retained supplier', c1: target?.name ?? '' },
      { c0: 'Billing email', c1: target?.email ?? '' },
      { c0: 'Suggested category', c1: supplierDefaults(session, merge.targetId)?.category || '—' },
      { c0: 'Expected currency', c1: target?.currency ?? '' }, { c0: 'Suggested tax treatment', c1: target?.tax ?? '' },
    ]), ...receipts, ...actions])
  }
  return undefined
}

/** Extra entry points use the same receipt editor and route controller. */
export const projectReceiptSupplierControls = (source: MockScreen, id: string, session: FinanceSession): MockScreen => {
  if (!['receipt_review', 'receipt_edit_ready', 'linked_receipt_edit', 'receipt_manual'].includes(id)) return source
  const values = receiptDraftValues(id, session), supplier = selectSupplier(session, values.supplierId)
  const existing = all(source.content, session).some(node =>
    node.interaction?.some(item => item.targetRoute === 'supplier_picker'))
  const additions = [...!existing ? [action('supplier-choose', 'chooseSupplier', 'supplier_picker')] : [],
    ...supplier ? [action('supplier-use-defaults', 'useDefaults', id)] : [],
    { id: 'supplier-tax-treatment', component: 'select', props: { labelKey: 'supplierJoins.taxTreatment',
      value: values.taxTreatment, options: [...new Set([...supplierTaxChoices, values.taxTreatment])] } }]
  // Insert before the financial editor's Save actions, keeping the existing body and Help owner.
  let inserted = false
  return mapFinanceScreen(source, node => {
    if (node.id === 'alert_280') return { ...node, props: { ...node.props,
      textKey: 'supplierJoins.categorySuggestion', textValues: { category: values.category } } }
    if (!supplier && node.interaction?.some(item => item.targetRoute === 'supplier_defaults')) return null
    if (!inserted && node.children?.some(child => child.component === 'select'
      && receiptFields[id]?.[child.id] === 'type')) {
      inserted = true
      return { ...node, children: [...additions, ...node.children!] }
    }
    return node
  })
}
