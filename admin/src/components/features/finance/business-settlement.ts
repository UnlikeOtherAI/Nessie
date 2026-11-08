import { invoiceForScreen } from './invoice-identity'
import { settingsAccountId } from './configuration-references'
import { financeAccounts, financeMovement, ledgerMinor } from './ledger-model'
import { allocationCashValid, paymentAllocationId } from './cash-allocation-policy'
import { additionalLedgerMovement } from './ledger-record'
import { minorUnits, movementAllocationBalance, validDate, settlements, selectInvoice, updateBusiness,
  type SettlementDraft,
  type Allocation, type InvoiceId } from './business-model'
import { financeField, type FinanceCommand, type FinanceSession, type FinanceTransition } from './finance-records'

type Form = { recordId: SettlementDraft['recordId']; fields: [string, string, string]; amount: string; kind?: 'refund' }
const forms: Record<string, Form> = {
  payment_create: { recordId: 'inv014', fields: ['input_1890', 'input_1891', 'select_1892'], amount: '750.00' },
  payment_new_013: { recordId: 'inv013', fields: ['input_2770', 'input_2771', 'select_2772'], amount: '300.00' },
  payment_new_015: { recordId: 'inv015', fields: ['input_1765', 'input_1766', 'select_1767'], amount: '600.00' },
  supplier_pay_new: { recordId: 'sp224', fields: ['input_2060', 'input_2061', 'select_2062'], amount: '140.00' },
  customer_refund: { recordId: 'inv014', fields: ['input_2426', 'input_2427', 'select_2428'], amount: '450.00',
    kind: 'refund' },
}
const amountFor = (session: FinanceSession, form: Form): string => {
  const balance = settlements(session, form.recordId)
  return ((form.kind === 'refund' ? balance.refundable : balance.due) / 100).toFixed(2)
}
const defaultAccount = (session: FinanceSession, currency: string) =>
  financeAccounts(session).find(item => !item.archived && item.currency === currency)
export const settlementFieldValues = (screen: string, session: FinanceSession): Record<string, string> => {
  const form = forms[screen] && { ...forms[screen], recordId: forms[screen]!.recordId === 'sp224'
    ? 'sp224' as const : invoiceForScreen(screen, session)! }
  const currency = form && form.recordId !== 'sp224' ? selectInvoice(session, form.recordId).currency : 'GBP'
  const account = defaultAccount(session, currency)
  return form ? { [form.fields[0]]: amountFor(session, form), [form.fields[1]]: '2026-11-04',
    [form.fields[2]]: account?.id ?? '' } : {}
}
const prepare = (session: FinanceSession, screen: string): SettlementDraft => {
  const form: Form = { ...forms[screen]!, recordId: forms[screen]!.recordId === 'sp224'
    ? 'sp224' : invoiceForScreen(screen, session)! }
  const prefix = `new-${screen}-`
  const index = Object.keys(session.records.business.allocations).filter(key => key.startsWith(prefix)).length + 1
  const currency = form.recordId !== 'sp224' ? selectInvoice(session, form.recordId).currency : 'GBP'
  const option = financeField(session, screen, form.fields[2], settlementFieldValues(screen, session)[form.fields[2]])
  const account = financeAccounts(session).find(item => item.id === settingsAccountId(session, option))
  return { id: `${prefix}${index}`, recordId: form.recordId,
    amount: financeField(session, screen, form.fields[0], amountFor(session, form)),
    date: financeField(session, screen, form.fields[1], '2026-11-04'),
    account: account?.name ?? '', accountId: account?.id,
    currency, kind: form.kind ?? 'payment' }
}

export const validateSettlement = (session: FinanceSession, draft: SettlementDraft): string | undefined => {
  const amount = minorUnits(draft.amount)
  const allocated = minorUnits(draft.allocation ?? draft.amount)
  const record = draft.recordId === 'sp224' ? undefined : selectInvoice(session, draft.recordId)
  if (!amount || !allocated || !validDate(draft.date)) return 'settlement'
  const account = financeAccounts(session).find(item => item.id === (draft.accountId
    ?? settingsAccountId(session, draft.account))
    && item.currency === draft.currency)
  if (draft.recordId !== 'sp224' && !record) return 'settlement'
  if (!account || account.archived && !draft.movementId || record
    && record.currency !== draft.currency) return 'account'
  if (record && (record.deleted || record.status !== 'issued')) return 'settlement'
  const balance = settlements(session, draft.recordId)
  const available = draft.kind === 'refund' ? balance.refundable : balance.due
  if (allocated > amount || allocated > available) return 'settlement'
  if (draft.movementId) {
    const movement = financeMovement(session, draft.movementId)
    if (!movement || movement.currency !== draft.currency || movement.accountId !== account.id
      || Math.sign(Number(movement.amount)) !== (draft.recordId === 'sp224' || draft.kind === 'refund' ? -1 : 1)) {
      return 'settlement'
    }
    const used = Object.values(session.records.business.allocations).filter(item => item.linked
      && item.movementId === draft.movementId && item.id !== draft.id).reduce((sum, item) => sum + item.amount, 0)
    const capacity = ledgerMinor(movement.amount, movement.currency)
    if (capacity === undefined || used + allocated > Math.abs(capacity)) return 'settlement'
  }
  return undefined
}

const canUnlink = (session: FinanceSession, allocation: Allocation): boolean => {
  if (!allocation.linked || allocation.kind === 'refund' || allocation.recordId === 'sp224') return true
  const balance = settlements(session, allocation.recordId)
  return balance.refunded <= Math.max(0, balance.paid - allocation.amount + balance.credit - balance.total)
}

/** Reuse the allocation identity and cash movement; any unused cash stays unallocated. */
export const reallocateBusinessPayment = (session: FinanceSession, allocationId: string,
  recordId: InvoiceId, amount: string): FinanceSession => {
  const b = session.records.business
  const allocation = b.allocations[allocationId]
  const movement = allocation && financeMovement(session, allocation.movementId)
  if (!allocation || !movement || allocation.kind !== 'payment' || allocation.recordId === 'sp224'
    || !b.invoices[recordId] || !canUnlink(session, allocation)) return updateBusiness(session, { error: 'settlement' })
  if (allocation.linked && allocation.recordId === recordId && allocation.amount === minorUnits(amount)) return session
  const detached = updateBusiness(session, { allocations: { ...b.allocations,
    [allocationId]: { ...allocation, linked: false } } })
  const draft: SettlementDraft = { id: allocationId, recordId, amount, movementId: movement.id,
    kind: 'payment', date: movement.date, account: movement.account, accountId: movement.accountId,
    currency: movement.currency }
  const error = validateSettlement(detached, draft)
  if (error) return updateBusiness(session, { error })
  const invoices = { ...b.invoices }
  for (const id of new Set([allocation.recordId, recordId])) {
    const record = invoices[id as InvoiceId]
    if (record) invoices[record.id] = { ...record, history: [...record.history,
      `Payment allocation changed · ${allocationId} · ${amount} ${movement.currency} · ${recordId}`] }
  }
  return updateBusiness(session, { allocations: { ...b.allocations,
    [allocationId]: { ...allocation, recordId, amount: minorUnits(amount)!, linked: true } },
  invoices, error: undefined })
}

/** The only business cash writer. Existing entries are allocated without copying cash. */
export const commitSettlement = (session: FinanceSession, draft: SettlementDraft): FinanceSession => {
  const b = session.records.business
  const retained = b.allocations[draft.id]
  if (retained?.linked || retained && !draft.movementId) return session
  const error = validateSettlement(session, draft)
  if (error) return updateBusiness(session, { error })
  const amount = minorUnits(draft.amount)!
  const movementId = draft.movementId ?? draft.id
  const record = draft.recordId === 'sp224' ? undefined : selectInvoice(session, draft.recordId)
  if (!draft.movementId) session = additionalLedgerMovement(session, {
    id: movementId, payee: record ? 'Oak & Co' : 'Studio Power', reference: record?.reference ?? 'SP-224',
    date: draft.date, account: draft.account, currency: draft.currency,
    amount: ((draft.recordId === 'sp224' || draft.kind === 'refund' ? -amount : amount) / 100).toFixed(2),
    category: draft.recordId === 'sp224' ? 'Utilities' : 'Client income',
    accountId: draft.accountId ?? settingsAccountId(session, draft.account),
    kind: draft.kind === 'refund' ? 'refund' : draft.recordId === 'sp224' ? 'expense' : 'income',
  })
  if (!financeMovement(session, movementId)) return updateBusiness(session, { error: 'settlement' })
  const allocation: Allocation = { id: draft.id, recordId: draft.recordId, movementId,
    amount: minorUnits(draft.allocation ?? draft.amount)!, kind: draft.kind, linked: true }
  return updateBusiness(session, { allocations: { ...b.allocations, [draft.id]: allocation },
    selectedAllocation: draft.id, settlement: structuredClone(draft), error: undefined,
    ...record ? { invoices: { ...b.invoices, [record.id]: { ...record, history: [...record.history,
      `${draft.kind === 'refund' ? 'Refund'
    : 'Payment'} · ${draft.amount} ${draft.currency} · ${draft.date} · ${movementId}`] } } } : {},
  })
}

const existingDraft = (session: FinanceSession, recordId: SettlementDraft['recordId'], movementId: string,
  kind: SettlementDraft['kind'] = 'payment'): SettlementDraft | undefined => {
  const movement = financeMovement(session, movementId)
  if (!movement) return undefined
  const balance = settlements(session, recordId)
  const available = movementAllocationBalance(session, movementId).unallocated
  const allocation = Math.min(available, kind === 'refund' ? balance.refundable : balance.due)
  const base = `allocation-${movementId}`
  const id = !session.records.business.allocations[base]?.linked ? base
    : `${base}-${recordId}-${Object.keys(session.records.business.allocations).filter(key => key.startsWith(base)).length}`
  return { id, recordId, movementId, kind,
    amount: Math.abs(Number(movement.amount)).toFixed(2), date: movement.date,
    allocation: (allocation / 100).toFixed(2), account: movement.account, accountId: movement.accountId,
    currency: movement.currency }
}
export const reduceBusinessSettlement = (command: FinanceCommand, transition: FinanceTransition): FinanceTransition => {
  let { session, destination } = transition
  const { screen, nodeId } = command
  const b = session.records.business
  const candidates: Record<string, [SettlementDraft['recordId'], string, SettlementDraft['kind']?]> = {
    payment_link_confirm: ['inv014', 'oak014-existing'], payment_link_013: ['inv013', 'oak013-existing'],
    supplier_pay_confirm: ['sp224', 'power-sp224b'], customer_refund_existing: ['inv014', 'oak-refund450', 'refund'],
    paid_refund_link: ['inv014', 'oak-refund1200', 'refund'],
  }
  if (destination && destination !== screen && candidates[destination]) {
    const [legacyId, movementId, kind] = candidates[destination]!
    const draft = existingDraft(session, legacyId === 'sp224' ? legacyId : invoiceForScreen(screen, session)!, movementId, kind)
    if (!draft) return { session: updateBusiness(session, { error: 'settlement' }), destination: screen }
    const error = validateSettlement(session, draft)
    return { session: updateBusiness(session, { settlement: draft, error }), destination: error ? screen : destination }
  }
  const review: Record<string, string> = { button_2774: 'payment_new_013', button_2064: 'supplier_pay_new' }
  if (nodeId && review[nodeId]) {
    const draft = prepare(session, review[nodeId]!)
    const error = validateSettlement(session, draft)
    return { session: updateBusiness(session, { settlement: draft, error }), destination: error ? screen : destination }
  }
  if (nodeId === 'button_3452') {
    const record = selectInvoice(session, invoiceForScreen(screen, session)!)
    const index = Object.keys(b.allocations).filter(key => key.startsWith('variant-payment-')).length + 1
    const draft: SettlementDraft = { id: `variant-payment-${index}`, recordId: record.id,
      amount: (settlements(session, record.id).due / 100).toFixed(2), date: '2026-11-04',
      account: defaultAccount(session, record.currency)?.name ?? '', accountId: defaultAccount(session,
    record.currency)?.id,
      currency: record.currency, kind: 'payment' }
    const error = validateSettlement(session, draft)
    return { session: updateBusiness(session, { settlement: draft, error }), destination: error ? screen : destination }
  }
  let draft: SettlementDraft | undefined
  if (['button_2929', 'button_3265'].includes(nodeId ?? '')) {
    const prefix = nodeId === 'button_2929' ? 'new-payment_new_013-' : 'new-supplier_pay_new-'
    draft = b.settlement?.id.startsWith(prefix) ? b.settlement : undefined
    if (!draft) return { session: updateBusiness(session, { error: 'settlement' }), destination: screen }
  }
  if (['button_1894', 'button_1769', 'button_2430'].includes(nodeId ?? '')) {
    draft = b.settlement?.recordId === invoiceForScreen(screen, session)
      && b.settlement?.id.startsWith(`new-${screen}-`) && b.allocations[b.settlement.id]
      ? b.settlement : prepare(session, screen)
  }
  const existing: Record<string, [InvoiceId | 'sp224', string, SettlementDraft['kind']?]> = {
    button_1886: ['inv014', 'oak014-existing'], button_3276: ['inv013', 'oak013-existing'],
    button_2066: ['sp224', 'power-sp224b'], button_3311: ['inv014', 'oak-refund450', 'refund'],
    button_3304: ['inv014', 'oak-refund1200', 'refund'],
  }
  if (nodeId && existing[nodeId]) {
    const [legacyId, movementId] = existing[nodeId]!
    const recordId = legacyId === 'sp224' ? legacyId : invoiceForScreen(screen, session)!
    draft = b.settlement?.movementId === movementId && b.settlement.recordId === recordId
      ? b.settlement : existingDraft(session, recordId, movementId, existing[nodeId]![2])
    if (!draft) return { session: updateBusiness(session, { error: 'settlement' }), destination: screen }
  }
  if (nodeId === 'button_3280') {
    const candidate = existingDraft(session, 'inv014', 'oak014-overage')
    if (!candidate) return { session: updateBusiness(session, { error: 'settlement' }), destination: screen }
    draft = { ...candidate,
      allocation: financeField(session, screen, 'input_3278', (settlements(session, 'inv014').due / 100).toFixed(2)) }
    const error = validateSettlement(session, draft)
    return { session: updateBusiness(session, { settlement: draft, error }), destination: error ? screen : destination }
  }
  if (nodeId === 'button_3283') {
    draft = b.settlement?.movementId === 'oak014-overage' ? b.settlement : undefined
    if (!draft) return { session: updateBusiness(session, { error: 'settlement' }), destination: screen }
  }
  if (nodeId === 'button_3454') {
    draft = b.settlement?.id.startsWith('variant-payment-') ? b.settlement : undefined
    if (!draft) return { session: updateBusiness(session, { error: 'settlement' }), destination: screen }
  }
  if (nodeId === 'button_3306') draft = b.settlement?.id === 'new-full-refund' ? b.settlement : {
    id: 'new-full-refund-' + invoiceForScreen(screen, session), recordId: invoiceForScreen(screen, session)!, amount: (settlements(session, invoiceForScreen(screen, session)!).refundable / 100).toFixed(2),
    date: '2026-11-04', account: defaultAccount(session, 'GBP')?.name ?? '',
    accountId: defaultAccount(session, 'GBP')?.id, currency: 'GBP', kind: 'refund',
  }
  if (draft) {
    session = commitSettlement(session, draft)
    if (session.records.business.error) destination = screen
  }
  if (nodeId?.startsWith('finance-unlink-') || nodeId?.startsWith('finance-relink-')) {
    const id = paymentAllocationId(session, screen)
    const allocation = b.allocations[id]
    if (allocation) {
      const linked = nodeId.startsWith('finance-relink-')
      if (linked === allocation.linked) return { session, destination }
      if (!linked && !canUnlink(session, allocation)) {
        return { session: updateBusiness(session, { error: 'settlement' }), destination: screen }
      }
      if (linked && !allocationCashValid(session, allocation)) {
        return { session: updateBusiness(session, { error: 'settlement' }), destination: screen }
      }
      const balance = settlements(session, allocation.recordId)
      const available = allocation.recordId === 'cn1082' ? balance.total - balance.refunded
        : allocation.kind === 'refund' ? balance.refundable : balance.due
      if (linked && allocation.amount > available) {
        return { session: updateBusiness(session, { error: 'settlement' }), destination: screen }
      }
      session = updateBusiness(session, { allocations: { ...b.allocations, [id]: { ...allocation, linked } },
        error: undefined })
      if (allocation.recordId.startsWith('inv') && linked !== allocation.linked) {
        const record = selectInvoice(session, allocation.recordId as InvoiceId)
        session = updateBusiness(session, { invoices: { ...session.records.business.invoices,
          [record.id]: { ...record, history: [...record.history, `${linked
    ? 'Linked' : 'Unlinked'} allocation · ${id}`] } } })
      }
    }
  }
  if (nodeId === 'finance-reallocate-payment') {
    const id = paymentAllocationId(session, screen)
    session = reallocateBusinessPayment(session, id,
      financeField(session, screen, 'business-allocation-target', String(b.allocations[id]?.recordId)) as InvoiceId,
      financeField(session, screen, 'business-allocation-amount', ((b.allocations[id]?.amount ?? 0) / 100).toFixed(2)))
  }
  if (forms[destination ?? ''] && !Object.hasOwn(forms, screen)
    && !['payment_review_013', 'supplier_pay_new_confirm'].includes(screen)) {
    session = updateBusiness(session, { settlement: undefined, error: undefined })
  }
  if (nodeId === 'button_704') {
    const allocation: Allocation = { id: 'office-refund-link', recordId: 'cn1082', movementId: 'office-refund',
      amount: 1200, kind: 'refund', linked: Boolean(b.allocations['office-refund-link']?.linked) }
    if (!allocationCashValid(session, allocation)) return {
      session: updateBusiness(session, { error: 'settlement' }), destination: screen,
    }
    session = updateBusiness(session, { allocations: { ...b.allocations,
      [allocation.id]: { ...allocation, linked: true } }, error: undefined })
  }
  return { session, destination }
}
