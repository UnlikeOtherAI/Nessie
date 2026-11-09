import type { FinanceSession } from './finance-records'
import { updateRetail } from './retail-record'

/** Authored scenario record identities travel through the existing route ledger. */
export const withRetailRoute = (session: FinanceSession, accountId?: string, receiptId?: string): FinanceSession => {
  const retail = session.records.home.retail
  return !accountId && !receiptId ? session : updateRetail(session, {
    ...accountId ? { selectedAccountId: accountId } : {},
    ...receiptId ? { receipts: { ...retail.receipts, selectedId: receiptId } } : {},
  })
}
export const retailNavigationPath = (path: string, session: FinanceSession): string => {
  const [pathname, search] = path.split('?'), params = new URLSearchParams(search)
  const retail = session.records.home.retail
  if (pathname === '/finance/retail_account' && retail.selectedAccountId) {
    params.set('retailAccount', retail.selectedAccountId)
  }
  if (['/finance/retail_receipt_review', '/finance/retail_receipt_ready'].includes(pathname!) && retail.receipts.selectedId) {
    params.set('retailReceipt', retail.receipts.selectedId)
  }
  return `${pathname}${params.size ? `?${params}` : ''}`
}
