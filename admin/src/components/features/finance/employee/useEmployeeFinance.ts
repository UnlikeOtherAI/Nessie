import { EMPLOYEE_RECEIPT_HISTORY_HEADER, EmployeeReceiptPageSchema } from '@nessie/schemas/finance-cash'
import { z } from 'zod'
import { PayrollOwnPayslipSchema } from '@nessie/schemas/finance-payroll-records'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { useFinancePageAdmission, useFinancePageRead } from '../../../../facades/finance-page-read'

export const mePath = '/finance/live/me'
export const myPayslipsPath = mePath + '?tab=payslips'
export const ownPayslipPath = (id: string) => mePath + '/payslips/' + encodeURIComponent(id)
export const reviewPath = '/finance/live/cash/receipts?tab=review'
export const ownApi = '/api/v1/finance/me/receipts'
export const reviewApi = '/api/v1/finance/expense-review'
export const payslipApi = '/api/v1/finance/me/payslips'

export function useEmployeeReceipts(staff: boolean, page: number, id?: string) {
  const api = useApiClient()
  const scope = useFinancePageAdmission()
  const base = staff ? reviewApi : ownApi
  const query = new URLSearchParams({ page: String(page), ...(id ? { id } : {}) })
  return useFinancePageRead(['employeeReceipts', base, page, id], async () => {
    const result = await api.get(base + '?' + query, EmployeeReceiptPageSchema,
      id ? { [EMPLOYEE_RECEIPT_HISTORY_HEADER]: '1' } : undefined)
    if (result.organizationId !== scope.organizationId || result.teamId !== scope.teamId) throw new Error('scope')
    return result
  }, true, 'keep-current', staff ? 'books' : 'employee')
}

const reviewCount = z.object({ organizationId: z.string().uuid(), teamId: z.string().uuid(),
  pending: z.number().int().nonnegative() })

export function usePendingReceiptReviews(enabled: boolean) {
  const api = useApiClient()
  const scope = useFinancePageAdmission()
  return useFinancePageRead(['employeeReceiptReviewCount'], async () => {
    const count = await api.get(reviewApi + '/count', reviewCount)
    if (count.organizationId !== scope.organizationId || count.teamId !== scope.teamId) throw new Error('scope')
    return count.pending
  }, enabled)
}

const payslips = z.object({ organizationId: z.string(), teamId: z.string(), available: z.boolean(),
  verifiedUntil: z.string().datetime().nullable(), rows: z.object({ id: z.string().uuid(), startOn: z.string(),
    endOn: z.string(), payOn: z.string(), adjustment: z.boolean() }).array() })

export function useOwnPayslips(enabled: boolean) {
  const api = useApiClient()
  const scope = useFinancePageAdmission()
  return useFinancePageRead(['employeePayslips'], async () => {
    const result = await api.get(payslipApi, payslips)
    if (result.organizationId !== scope.organizationId || result.teamId !== scope.teamId) throw new Error('scope')
    return result
  }, enabled, 'retire', 'employee')
}

export function useOwnPayslip(id: string | undefined, enabled: boolean) {
  const api = useApiClient()
  const scope = useFinancePageAdmission()
  return useFinancePageRead(['employeePayslip', id], async () => {
    const result = await api.get(payslipApi + '/' + encodeURIComponent(id!) + '/detail', PayrollOwnPayslipSchema)
    if (result.organizationId !== scope.organizationId || result.teamId !== scope.teamId) throw new Error('scope')
    return result
  }, enabled && z.string().uuid().safeParse(id).success, 'retire', 'employee')
}
