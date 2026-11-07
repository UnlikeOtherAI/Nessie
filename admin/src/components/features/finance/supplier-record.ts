import { emptySupplier, updateBusiness, type Supplier } from './business-model'
import { financeField, type FinanceCommand, type FinanceSession, type FinanceTransition } from './finance-records'

export const supplierRouteId = (screen: string, session: FinanceSession): string => ({
  supplier_power: 'power', supplier_eurotrain: 'eurotrain', supplier_cafe: 'cafe',
}[screen] ?? session.records.business.selectedSupplierId ?? 'office')
const fields: Record<string, keyof Supplier> = { input_1106: 'name', input_1107: 'taxNumber',
  input_1108: 'email', input_1109: 'address', select_1122: 'category', select_1123: 'currency', select_1124: 'tax' }
export const supplierFieldValues = (screen: string, session: FinanceSession): Record<string, string> => {
  const b = session.records.business
  const source = screen === 'supplier_new' ? b.supplierDraft : screen === 'supplier_defaults'
    ? b.suppliers[b.selectedSupplierId ?? 'office'] : undefined
  return source ? Object.fromEntries(Object.entries(fields).map(([id, key]) => [id, String(source[key] ?? '')])) : {}
}
export const setSupplierField = (session: FinanceSession, screen: string, id: string,
  value: string): FinanceSession | undefined => {
  if (screen !== 'supplier_new' || !fields[id]) return undefined
  return updateBusiness(session, { supplierDraft: { ...session.records.business.supplierDraft, [fields[id]]: value },
    error: undefined })
}
const clearSupplierFields = (session: FinanceSession): FinanceSession => ({ ...session,
  fields: Object.fromEntries(Object.entries(session.fields).filter(([key]) => !key.startsWith('supplier_new:'))),
})
export const reduceSupplierRecord = (command: FinanceCommand, transition: FinanceTransition): FinanceTransition => {
  let { session, destination } = transition
  const { nodeId, screen } = command
  const b = session.records.business
  if (destination === 'supplier_picker') session = updateBusiness(session, { pickerOrigin: screen })
  if (destination === 'supplier_new' && screen !== 'supplier_new') {
    const edit = nodeId === 'button_1103'
    session = updateBusiness(clearSupplierFields(session), { supplierDraft: edit
      ? { ...b.suppliers[supplierRouteId(screen, session)]! } : emptySupplier(`supplier-${b.supplierSequence}`),
    supplierOrigin: screen, error: undefined })
  }
  if (nodeId?.startsWith('business-supplier-') && b.suppliers[nodeId.slice('business-supplier-'.length)]) {
    session = updateBusiness(session, { selectedSupplierId: nodeId.slice('business-supplier-'.length) })
  }
  else if (destination === 'supplier' && ['suppliers', 'suppliers_page_2'].includes(screen)) {
    session = updateBusiness(session, { selectedSupplierId: 'office' })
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
    session = updateBusiness(clearSupplierFields(session), { suppliers: { ...b.suppliers, [id]: draft },
      supplierDraft: draft, selectedSupplierId: id, supplierSequence: b.supplierSequence + (b.suppliers[id] ? 0 : 1),
      error: undefined })
    destination = 'supplier'
    if (b.supplierOrigin === 'supplier_picker') {
      const origin = b.pickerOrigin ?? 'receipt_review'
      session = { ...session, fields: { ...session.fields,
        [`${origin}:${origin === 'receipt_edit_ready' ? 'input_375' : 'input_286'}`]: draft.name,
        [`${origin}:business-supplier-id`]: id } }
      destination = origin
    }
  }
  if (screen === 'supplier_new' && destination !== 'supplier_new' && nodeId !== 'button_1110'
    && !command.actions.some(action => action.stateKey === 'finance_task')) {
    session = updateBusiness(clearSupplierFields(session), { supplierDraft: emptySupplier(), error: undefined })
    destination = b.supplierOrigin === 'supplier_picker' ? 'supplier_picker' : 'suppliers'
  }
  if (nodeId === 'button_1126') {
    const id = b.selectedSupplierId ?? 'office'
    const record = b.suppliers[id]!
    const next = { ...record, category: financeField(session, screen, 'select_1122', record.category),
      currency: financeField(session, screen, 'select_1123', record.currency),
      tax: financeField(session, screen, 'select_1124', record.tax) }
    session = updateBusiness(session, { suppliers: { ...b.suppliers, [id]: next } })
  }
  if (destination === 'supplier_defaults' || screen === 'supplier_defaults' && destination !== 'supplier_defaults') {
    session = { ...session, fields: Object.fromEntries(Object.entries(session.fields)
      .filter(([key]) => !key.startsWith('supplier_defaults:'))) }
  }
  if (nodeId === 'button_1136') session = updateBusiness(session, { suppliers: { ...b.suppliers,
    'office-duplicate': { ...b.suppliers['office-duplicate']!, mergedInto: 'office' } } })
  if (screen === 'supplier_picker' && (nodeId === 'section_1119' || nodeId?.startsWith('business-pick-supplier-'))) {
    const id = nodeId === 'section_1119' ? 'office' : nodeId.slice('business-pick-supplier-'.length)
    const supplier = b.suppliers[id]
    if (supplier) {
      // The receipt domain consumes this explicit draft choice; no committed receipt is renamed here.
      const origin = b.pickerOrigin ?? 'receipt_review'
      session = { ...session, fields: { ...session.fields,
        [`${origin}:${origin === 'receipt_edit_ready' ? 'input_375' : 'input_286'}`]: supplier.name,
        [`${origin}:business-supplier-id`]: id } }
      destination = origin
    }
  }
  return { session, destination }
}
