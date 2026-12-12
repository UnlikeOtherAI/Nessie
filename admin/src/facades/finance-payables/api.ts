import type { ApiClient } from '@nessie/client-core'
import { FINANCE_PAYABLE_PAGE_SIZE, UnpaidBillPageSchema, FinancePayableEntryPageSchema, FinancePayablePageSchema, type FinancePayableCommand } from '@nessie/schemas/finance-payables'
import { submitCashOperation } from '../finance-cash/api'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useFinancePageAdmission, useFinancePageRead } from '../finance-page-read'

const path = '/api/v1/finance/cash/payables'

export function useUnpaidBills(page: number, since: string, until: string) {
  const api = useApiClient()
  const admission = useFinancePageAdmission()
  const query = new URLSearchParams({ page: String(page), ...(since && { since }), ...(until && { until }) })
  return useFinancePageRead(['unpaid-bills', query.toString()], async () => {
    const result = UnpaidBillPageSchema.parse(await api.get(path + '/unpaid?' + query.toString()))
    const lastPage = Math.max(1, Math.ceil(result.count / FINANCE_PAYABLE_PAGE_SIZE))
    if (result.organizationId !== admission.organizationId || result.teamId !== admission.teamId
      || result.page !== Math.min(page, lastPage) || (result.since ?? '') !== since || (result.until ?? '') !== until)
      throw new Error('Unpaid bill response scope mismatch')
    return result
  }, true)
}

export function usePayableEntries(supplierId: string, billId: string, page: number, search: string) {
  const api = useApiClient()
  const admission = useFinancePageAdmission()
  const query = new URLSearchParams({ supplierId, billId, page: String(page), search })
  return useFinancePageRead(['payable-entries', query.toString()], async () => {
    const result = FinancePayableEntryPageSchema.parse(await api.get(path + '/payment-entries?' + query.toString()))
    if (result.organizationId !== admission.organizationId || result.teamId !== admission.teamId
      || result.billId !== billId || result.page !== page) throw new Error('Payable entry response scope mismatch')
    return result
  }, true)
}

export function usePayablePage(supplierId: string, billId: string | undefined, page: number, enabled: boolean) {
  const api = useApiClient()
  const admission = useFinancePageAdmission()
  const query = new URLSearchParams({ supplierId, page: String(page), ...(billId && { billId }) })
  return useFinancePageRead(['payables', query.toString()], async () => {
    const result = FinancePayablePageSchema.parse(await api.get(path + '?' + query.toString()))
    if (result.organizationId !== admission.organizationId || result.teamId !== admission.teamId
      || result.supplier.id !== supplierId || result.page !== page || result.selectedBill?.id !== billId) {
      throw new Error('Payable response scope mismatch')
    }
    return result
  }, enabled)
}

export const submitPayable = (api: ApiClient, command: FinancePayableCommand, canUse: () => boolean) =>
  submitCashOperation(api, path, 'payables', command, canUse)
