import type { FinanceCommand, FinanceSession, FinanceTransition } from './finance-records'
import { ledgerAmount, ledgerMinor, type LedgerAccount } from './ledger-model'
import { initialReceiptDomain, newManualReceipt, putReceipt, type ReceiptDomain } from './receipt-model'
import { commitReceipt, discardReceiptDraft } from './receipt-editor'
import { clearFileSelection, fileDraft } from './receipt-files'

/** Authored Retail scenario data. This is neither a UOA team nor an entitlement store. */
export type RetailRecords = {
  currency?: string; currencyDraft?: string; currencyOrigin?: string; accounts: Record<string, LedgerAccount>
  accountDraft?: Pick<LedgerAccount, 'id' | 'name' | 'currency' | 'opening'>
  selectedAccountId?: string; nextAccount: number; accountOrigin?: string
  receipts: ReceiptDomain; error?: { screen: string; key: string }
}
export const initialRetailRecords = (): RetailRecords => ({ accounts: {}, nextAccount: 1,
  receipts: { ...initialReceiptDomain(), byId: {}, drafts: {}, conflicts: {}, selectedId: '' } })
export const updateRetail = (session: FinanceSession, patch: Partial<RetailRecords>): FinanceSession => ({
  ...session, records: { ...session.records, home: { ...session.records.home,
    retail: { ...session.records.home.retail, ...patch } } },
})
/** Reuse the receipt domain's validators, draft commits, picker and byte contract within this scenario. */
export const retailReceiptSession = (session: FinanceSession): FinanceSession => ({
  ...session, records: { ...session.records, receipts: session.records.home.retail.receipts },
})
export const retainRetailReceipts = (session: FinanceSession, scoped: FinanceSession): FinanceSession =>
  updateRetail(session, { receipts: scoped.records.receipts })
const currencies = ['GBP', 'EUR', 'CZK']
export const retailDerivedStateKeys = new Set(['retail_setup_done', 'retail_account_created', 'retail_receipt_created'])
const accountFields: Record<string, 'name' | 'currency' | 'opening'> = {
  input_3614: 'name', select_3615: 'currency', input_3616: 'opening',
}
const receiptFields = { 'retail-supplier': 'supplier', 'retail-date': 'date', 'retail-total': 'total',
  'retail-currency': 'currency', 'retail-category': 'category' } as const
const accountDraft = (session: FinanceSession) => session.records.home.retail.accountDraft ?? {
  id: `retail-account-${session.records.home.retail.nextAccount}`, name: 'Retail till',
  currency: session.records.home.retail.currency ?? 'GBP', opening: '0.00',
}
export const retailFieldChange = (session: FinanceSession, screen: string, id: string,
  value: string): FinanceSession | undefined => {
  if (screen === 'retail_setup' && id === 'select_1921') return updateRetail(session, {
    currencyDraft: value, error: undefined })
  if (screen === 'retail_account_new' && accountFields[id]) return updateRetail(session, {
    accountDraft: { ...accountDraft(session), [accountFields[id]!]: value }, error: undefined,
  })
  const field = receiptFields[id as keyof typeof receiptFields]
  if (screen !== 'retail_receipt_review' || !field) return undefined
  const domain = session.records.home.retail.receipts, receipt = domain.byId[domain.selectedId]
  if (!receipt || receipt.status === 'Ready') return session
  return updateRetail(session, { receipts: { ...domain, drafts: { ...domain.drafts,
    [receipt.id]: { values: { ...domain.drafts[receipt.id]?.values ?? receipt.values, [field]: value }, errors: {} },
  } } })
}
export const retailFieldValues = (session: FinanceSession, screen: string): Record<string, string> => {
  const retail = session.records.home.retail
  if (screen === 'retail_setup') return { select_1921: retail.currencyDraft ?? retail.currency ?? 'GBP' }
  if (screen === 'retail_account_new') return Object.fromEntries(Object.entries(accountFields)
    .map(([id, key]) => [id, accountDraft(session)[key]]))
  return {}
}
const failure = (session: FinanceSession, screen: string, key: string): FinanceTransition => ({
  session: updateRetail(session, { error: { screen, key } }), destination: screen,
})
export const reduceRetailRecord = (command: FinanceCommand, result: FinanceTransition): FinanceTransition => {
  let { session, destination } = result
  const { screen, nodeId = '' } = command
  let retail = session.records.home.retail
  if (destination === 'retail_setup' && screen !== destination) session = updateRetail(session, {
    currencyDraft: retail.currency ?? 'GBP', currencyOrigin: screen.startsWith('retail_') ? screen : 'retail_empty',
    error: undefined,
  })
  if (screen === 'retail_setup' && nodeId === 'button_1923') {
    const currency = retail.currencyDraft ?? retail.currency ?? 'GBP'
    if (!currencies.includes(currency)) return failure(session, screen, 'retailCurrency')
    session = updateRetail(session, { currency, currencyDraft: undefined, error: undefined })
  } else if (screen === 'retail_setup' && destination && destination !== screen) {
    if (['retail-cancel', 'button_8929'].includes(nodeId)) destination = retail.currencyOrigin ?? 'retail_empty'
    session = updateRetail(session, { currencyDraft: undefined, error: undefined })
  }
  if (destination === 'retail_account_new' && screen !== destination) session = updateRetail(session, {
    accountDraft: { ...accountDraft(session) }, accountOrigin: screen, error: undefined,
  })
  if (screen === 'retail_account_new') {
    if (nodeId === 'button_3617') {
      if (!retail.currency) return { session, destination: 'retail_setup' }
      // A repeated submission without a new editor cannot create a second account.
      if (!retail.accountDraft && retail.selectedAccountId) return { session, destination: 'retail_account' }
      const draft = accountDraft(session), opening = ledgerMinor(draft.opening, draft.currency)
      if (!draft.name.trim() || !currencies.includes(draft.currency) || opening === undefined) {
        return failure(session, screen, 'retailAccount')
      }
      const account: LedgerAccount = { ...draft, name: draft.name.trim(),
        opening: ledgerAmount(opening, draft.currency),
        type: 'Cash', archived: false, date: '2026-11-05' }
      session = updateRetail(session, { accounts: { ...retail.accounts, [draft.id]: account },
        selectedAccountId: draft.id, accountDraft: undefined, nextAccount: retail.nextAccount + 1, error: undefined })
    } else if (destination && destination !== screen) {
      if (['retail-cancel', 'button_13208'].includes(nodeId)) destination = retail.accountOrigin ?? 'retail_accounts'
      session = updateRetail(session, { accountDraft: undefined, error: undefined })
    }
  }
  if (nodeId.startsWith('retail-account:')) {
    const id = nodeId.slice('retail-account:'.length)
    if (retail.accounts[id]) session = updateRetail(session, { selectedAccountId: id })
  }
  if (destination === 'retail_capture' && screen !== destination) {
    session = retainRetailReceipts(session, clearFileSelection(retailReceiptSession(session), 'retail_capture'))
    retail = session.records.home.retail
  }
  if (screen === 'retail_capture' && nodeId === 'button_3622') {
    if (!retail.currency) return { session, destination: 'retail_setup' }
    const scoped = retailReceiptSession(session), draft = fileDraft(scoped, screen)
    if (draft?.checking) return failure(session, screen, 'retailChecking')
    if (!draft?.choices.length || draft.choices.length !== 1 || draft.choices[0]?.error) {
      return failure(session, screen, 'retailFile')
    }
    const source = draft.choices[0]!.source, id = `retail-receipt-${source.id}`
    const existing = retail.receipts.byId[id]
    const receipt = existing ?? { ...newManualReceipt(id), sourceId: source.id, sources: [source], reviewMethod: 'source' as const,
      values: { ...newManualReceipt(id).values, supplier: '', reference: source.filename, currency: retail.currency,
        date: '2026-11-05', total: '', category: 'Travel', tags: '' } }
    const saved = putReceipt(scoped, receipt)
    session = retainRetailReceipts(session, { ...saved, records: { ...saved.records,
      receipts: { ...saved.records.receipts, selectedId: id } } })
    session = updateRetail(session, { error: undefined }); destination = 'retail_receipt_review'
  } else if (screen === 'retail_capture' && destination && destination !== screen) {
    session = retainRetailReceipts(session, clearFileSelection(retailReceiptSession(session), screen))
  }
  if (nodeId.startsWith('retail-receipt:')) {
    const id = nodeId.slice('retail-receipt:'.length)
    if (retail.receipts.byId[id]) session = updateRetail(session, { receipts: { ...retail.receipts, selectedId: id } })
  }
  if (screen === 'retail_receipt_review' && nodeId === 'button_3625') {
    const domain = retail.receipts
    if (!domain.byId[domain.selectedId]) return { session, destination: 'retail_capture' }
    const saved = commitReceipt(retailReceiptSession(session), screen, true)
    session = retainRetailReceipts(session, saved.session)
    destination = saved.ok ? 'retail_receipt_ready' : screen
  }
  if (nodeId === 'retail-discard-review') session = retainRetailReceipts(session,
    discardReceiptDraft(retailReceiptSession(session), retail.receipts.selectedId))
  retail = session.records.home.retail
  // Authored visibility is a read projection, never a writable authority.
  session = { ...session, state: { ...session.state, retail_setup_done: Boolean(retail.currency),
    retail_account_created: Object.keys(retail.accounts).length > 0,
    retail_receipt_created: Object.values(retail.receipts.byId).some(item => item.status === 'Ready') } }
  return { session, destination }
}

export const retailDestination = (route: string, session: FinanceSession): string => {
  const retail = session.records.home.retail
  if (!retail.currency && ['retail_configured', 'retail_account_new', 'retail_capture'].includes(route)) return 'retail_setup'
  if (route === 'retail_account' && !retail.accounts[retail.selectedAccountId ?? '']) return 'retail_accounts'
  if (['retail_receipt_review', 'retail_receipt_ready'].includes(route)) {
    const receipt = retail.receipts.byId[retail.receipts.selectedId]
    return !receipt ? 'retail_receipts' : receipt.status === 'Ready' ? 'retail_receipt_ready' : 'retail_receipt_review'
  }
  return route
}
