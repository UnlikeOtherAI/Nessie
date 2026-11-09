import { emptySupplier, selectSupplier, updateBusiness, type Supplier } from './business-model'
import { financeField, type FinanceCommand, type FinanceSession, type FinanceTransition } from './finance-records'
import { receiptDraftValues, receiptFields, receiptForScreen } from './receipt-editor'
import { updateReceiptDomain } from './receipt-model'
import { chooseReceiptSupplier, supplierCurrencyChoices, supplierTaxChoices } from './supplier-joins'
import { resolveFinanceCategoryForNewUse } from './settings-model'

export const supplierRouteId = (screen: string, session: FinanceSession): string => {
  const id = ({ supplier_power: 'power', supplier_eurotrain: 'eurotrain', supplier_cafe: 'cafe' } as Record<string, string>)[screen]
    ?? session.records.business.selectedSupplierId ?? 'office'
  return selectSupplier(session, id)?.id ?? id
}
const fields: Record<string, keyof Supplier> = { input_1106: 'name', input_1107: 'taxNumber',
  input_1108: 'email', input_1109: 'address' }
export const supplierFieldValues = (screen: string, session: FinanceSession): Record<string, string> => {
  const b = session.records.business
  if (screen === 'supplier_new') return Object.fromEntries(Object.entries(fields)
    .map(([id, key]) => [id, String(b.supplierDraft[key] ?? '')]))
  if (screen === 'supplier_defaults') {
    const supplier = selectSupplier(session, supplierRouteId(screen, session))
    return supplier ? { select_1122: supplier.categoryId
      ? resolveFinanceCategoryForNewUse(session, supplier.categoryId)?.id ?? '' : '', select_1123: supplier.currency,
      select_1124: supplier.tax } : {}
  }
  if (screen === 'supplier_merge') return { select_1130: b.supplierMerge?.targetId ?? 'office' }
  return {}
}
export const setSupplierField = (session: FinanceSession, screen: string, id: string,
  value: string): FinanceSession | undefined => {
  if (screen === 'supplier_new' && fields[id]) return updateBusiness(session, {
    supplierDraft: { ...session.records.business.supplierDraft, [fields[id]]: value }, error: undefined })
  if (screen === 'supplier_defaults' && ['select_1122', 'select_1123', 'select_1124'].includes(id)) {
    return updateBusiness({ ...session, fields: { ...session.fields, [`${screen}:${id}`]: value } }, { error: undefined })
  }
  if (screen === 'supplier_merge' && id === 'select_1130') {
    const sourceId = value === 'office' ? 'office-duplicate' : 'office'
    return updateBusiness(session, { supplierMerge: { sourceId, targetId: value }, error: undefined })
  }
  return undefined
}
const clearFields = (session: FinanceSession, screen: string): FinanceSession => ({ ...session,
  fields: Object.fromEntries(Object.entries(session.fields).filter(([key]) => !key.startsWith(`${screen}:`))),
})
const returnToSupplier = (session: FinanceSession): string => {
  const id = supplierRouteId('supplier', session)
  return ({ cafe: 'supplier_cafe', power: 'supplier_power', eurotrain: 'supplier_eurotrain' } as Record<string, string>)[id]
    ?? 'supplier'
}
export const reduceSupplierRecord = (command: FinanceCommand, transition: FinanceTransition): FinanceTransition => {
  let { session, destination } = transition
  const { nodeId = '', screen } = command
  const b = session.records.business
  if (nodeId === 'supplier-clear-search') session = clearFields(session, 'supplier_picker')
  if (destination === 'supplier_picker' && receiptFields[screen]) {
    const receipt = receiptForScreen(screen, session)
    session = updateReceiptDomain(session, { drafts: { ...session.records.receipts.drafts,
      [receipt.id]: { ...session.records.receipts.drafts[receipt.id],
        values: receiptDraftValues(screen, session), errors: {} } } })
    session = updateBusiness(clearFields(session, 'supplier_picker'), { pickerOrigin: screen,
      supplierPicker: { receiptId: receipt.id, returnRoute: screen }, error: undefined })
  }
  if (destination === 'supplier_defaults') {
    const id = receiptFields[screen] ? receiptDraftValues(screen, session).supplierId : supplierRouteId(screen, session)
    const owner = selectSupplier(session, id)
    if (!owner) return { session, destination: screen }
    session = updateBusiness(session, { selectedSupplierId: owner.id, supplierOrigin: screen, error: undefined })
    if (receiptFields[screen]) session = updateBusiness(session, { supplierPicker: {
      receiptId: receiptForScreen(screen, session).id, returnRoute: screen } })
  }
  if (destination === 'supplier_new' && screen !== 'supplier_new') {
    const edit = nodeId === 'button_1103'
    session = updateBusiness(clearFields(session, 'supplier_new'), { supplierDraft: edit
      ? { ...selectSupplier(session, supplierRouteId(screen, session))! } : emptySupplier(`supplier-${b.supplierSequence}`),
    supplierOrigin: screen, error: undefined })
  }
  if (nodeId.startsWith('business-supplier-') && b.suppliers[nodeId.slice('business-supplier-'.length)]) {
    session = updateBusiness(session, { selectedSupplierId: selectSupplier(session,
      nodeId.slice('business-supplier-'.length))!.id })
  } else if (['supplier_power', 'supplier_cafe', 'supplier_eurotrain'].includes(destination ?? '')) {
    session = updateBusiness(session, { selectedSupplierId: supplierRouteId(destination!, session) })
  } else if (destination === 'supplier' && ['suppliers', 'suppliers_page_2'].includes(screen)) {
    session = updateBusiness(session, { selectedSupplierId: selectSupplier(session, 'office')!.id })
  }
  if (nodeId === 'button_1110') {
    let draft = b.supplierDraft
    for (const [id, key] of Object.entries(fields)) {
      if (session.fields[`${screen}:${id}`] !== undefined) draft = { ...draft, [key]: session.fields[`${screen}:${id}`] }
    }
    if (!draft.name.trim() || draft.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.email)) {
      return { session: updateBusiness(session, { supplierDraft: draft, error: 'supplier' }), destination: screen }
    }
    const id = draft.id || `supplier-${b.supplierSequence}`
    draft = { ...draft, id, name: draft.name.trim() }
    session = updateBusiness(clearFields(session, 'supplier_new'), { suppliers: { ...b.suppliers, [id]: draft },
      supplierDraft: draft, selectedSupplierId: id, supplierSequence: b.supplierSequence + (b.suppliers[id] ? 0 : 1),
      error: undefined })
    destination = returnToSupplier(session)
    if (b.supplierOrigin === 'supplier_picker' && b.supplierPicker) {
      session = chooseReceiptSupplier(session, b.supplierPicker.receiptId, id)
      destination = b.supplierPicker.returnRoute
    }
  }
  if (screen === 'supplier_new' && destination && destination !== 'supplier_new' && nodeId !== 'button_1110'
    && !command.actions.some(action => action.stateKey === 'finance_task') && destination !== 'team_switch') {
    session = updateBusiness(clearFields(session, 'supplier_new'), { supplierDraft: emptySupplier(), error: undefined })
    destination = b.supplierOrigin === 'supplier_picker' ? 'supplier_picker'
      : b.supplierOrigin?.startsWith('supplier') && b.supplierOrigin !== 'suppliers' ? returnToSupplier(session) : 'suppliers'
  }
  if (screen === 'supplier_picker') {
    const task = b.supplierPicker ?? { receiptId: session.records.receipts.selectedId, returnRoute: 'receipt_review' }
    if (nodeId === 'section_1119' || nodeId.startsWith('business-pick-supplier-')) {
      const id = nodeId === 'section_1119' ? 'office' : nodeId.slice('business-pick-supplier-'.length)
      if (selectSupplier(session, id)) {
        session = chooseReceiptSupplier(session, task.receiptId, id)
        session = updateBusiness(session, { supplierPicker: task })
      }
      destination = task.returnRoute
    } else if (destination === 'receipt_review') destination = task.returnRoute
  }
  if (nodeId === 'supplier-use-defaults' && receiptFields[screen]) {
    const receipt = receiptForScreen(screen, session)
    session = chooseReceiptSupplier(session, receipt.id, receiptDraftValues(screen, session).supplierId, true)
  }
  if (nodeId === 'button_1126') {
    const id = supplierRouteId(screen, session), record = selectSupplier(session, id)!
    const categoryId = financeField(session, screen, 'select_1122', record.categoryId)
    const category = resolveFinanceCategoryForNewUse(session, categoryId)
    const currency = financeField(session, screen, 'select_1123', record.currency)
    const tax = financeField(session, screen, 'select_1124', record.tax)
    if (!category || category.kind !== 'Expense'
      || !supplierCurrencyChoices.includes(currency) || !supplierTaxChoices.includes(tax)) return {
      session: updateBusiness(session, { error: 'supplierDefaults' }), destination: screen,
    }
    session = updateBusiness(session, { suppliers: { ...b.suppliers, [id]: { ...record,
      categoryId: category.id, category: category.name, currency, tax } }, error: undefined })
  }
  if (destination === 'supplier_defaults' || screen === 'supplier_defaults' && destination !== 'supplier_defaults') {
    session = clearFields(session, 'supplier_defaults')
    session = updateBusiness(session, { error: undefined })
    if (screen === 'supplier_defaults' && destination === 'supplier') destination = receiptFields[b.supplierOrigin ?? '']
      ? b.supplierPicker?.returnRoute ?? 'receipt_review' : returnToSupplier(session)
  }
  if (destination === 'supplier_merge' && screen !== 'supplier_merge_confirm') session = updateBusiness(session,
    { supplierMerge: { sourceId: 'office-duplicate', targetId: 'office' }, error: undefined })
  if (screen === 'supplier_merge' && nodeId === 'button_1132') {
    const merge = b.supplierMerge ?? { sourceId: 'office-duplicate', targetId: 'office' }
    if (!['office', 'office-duplicate'].includes(merge.sourceId)
      || !['office', 'office-duplicate'].includes(merge.targetId) || merge.sourceId === merge.targetId) {
      return { session: updateBusiness(session, { error: 'supplierMerge' }), destination: screen }
    }
    session = updateBusiness(session, { supplierMerge: merge, error: undefined })
  }
  if (nodeId === 'button_1136') {
    const merge = b.supplierMerge
    if (!merge && !b.suppliers.office?.mergedInto && !b.suppliers['office-duplicate']?.mergedInto) return {
      session: updateBusiness(session, { supplierMerge: { sourceId: 'office-duplicate', targetId: 'office' } }),
      destination: 'supplier_merge',
    }
    if (merge && merge.sourceId !== merge.targetId && ['office', 'office-duplicate'].includes(merge.sourceId)
      && ['office', 'office-duplicate'].includes(merge.targetId)
      && !b.suppliers[merge.sourceId]?.mergedInto && !b.suppliers[merge.targetId]?.mergedInto) {
      session = updateBusiness(session, { suppliers: { ...b.suppliers,
        [merge.sourceId]: { ...b.suppliers[merge.sourceId]!, mergedInto: merge.targetId } },
      selectedSupplierId: merge.targetId, supplierMerge: undefined })
    }
    destination = 'supplier'
  }
  if (['button_1133', 'button_1137'].includes(nodeId)) session = updateBusiness(session, { supplierMerge: undefined })
  if (['supplier_merge', 'supplier_merge_confirm'].includes(screen) && destination
    && !['supplier_merge', 'supplier_merge_confirm'].includes(destination) && nodeId !== 'button_1136') {
    session = updateBusiness(session, { supplierMerge: undefined, error: undefined })
  }
  return { session, destination }
}

export const supplierDestination = (route: string, session: FinanceSession): string => {
  if (['supplier_merge', 'supplier_merge_confirm'].includes(route)
    && (session.records.business.suppliers.office?.mergedInto
      || session.records.business.suppliers['office-duplicate']?.mergedInto)) return 'supplier'
  return route
}
