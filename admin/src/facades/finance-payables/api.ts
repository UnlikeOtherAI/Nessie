import type { ApiClient } from '@nessie/client-core'
import {
  FINANCE_PAYABLE_PAGE_SIZE, FinancePayableEntryPageSchema, FinancePayablePageSchema,
  UnpaidBillPageSchema, type FinancePayableCommand,
} from '@nessie/schemas/finance-payables'
import { buildQueryString } from '../../lib/url'
import { submitCashOperation } from '../finance-cash/api'
import { useScopedFinanceRead } from '../finance-shared/read'

const path = '/api/v1/finance/cash/payables'

export function useUnpaidBills(page: number, since: string, until: string) {
  const qs = buildQueryString({ page, since, until })
  return useScopedFinanceRead(['unpaid-bills', qs], `${path}/unpaid?${qs}`, UnpaidBillPageSchema, {
    scopeError: 'Unpaid bill response scope mismatch',
    verify: result => {
      const lastPage = Math.max(1, Math.ceil(result.count / FINANCE_PAYABLE_PAGE_SIZE))
      return result.page === Math.min(page, lastPage) && (result.since ?? '') === since && (result.until ?? '') === until
    },
  })
}

export function usePayableEntries(supplierId: string, billId: string, page: number, search: string) {
  const qs = new URLSearchParams({ supplierId, billId, page: String(page), search }).toString()
  return useScopedFinanceRead(['payable-entries', qs], `${path}/payment-entries?${qs}`, FinancePayableEntryPageSchema, {
    scopeError: 'Payable entry response scope mismatch',
    verify: result => result.billId === billId && result.page === page,
  })
}

export function usePayablePage(supplierId: string, billId: string | undefined, page: number, enabled: boolean) {
  const qs = buildQueryString({ supplierId, page, billId })
  return useScopedFinanceRead(['payables', qs], `${path}?${qs}`, FinancePayablePageSchema, {
    enabled,
    scopeError: 'Payable response scope mismatch',
    verify: result => result.supplier.id === supplierId && result.page === page && result.selectedBill?.id === billId,
  })
}

export const submitPayable = (api: ApiClient, command: FinancePayableCommand, canUse: () => boolean) =>
  submitCashOperation(api, path, 'payables', command, canUse)
