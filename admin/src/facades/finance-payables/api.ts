import type { ApiClient } from '@nessie/client-core'
import { FinancePayableEntryPageSchema, FinancePayablePageSchema, type FinancePayableCommand } from '@nessie/schemas/finance-payables'
import { submitCashOperation } from '../finance-cash/api'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useFinancePageAdmission, useFinancePageRead } from '../finance-page-read'

const path = '/api/finance/cash/payables'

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
