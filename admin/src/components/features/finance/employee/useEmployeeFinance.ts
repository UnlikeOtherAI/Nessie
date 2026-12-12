import { EMPLOYEE_RECEIPT_HISTORY_HEADER, EmployeeReceiptPageSchema } from '@nessie/schemas/finance-cash'
import { PayrollOwnPayslipSchema } from '@nessie/schemas/finance-payroll-records'
import { z } from 'zod'
import { useScopedFinanceRead } from '../../../../facades/finance-shared/read'

export const mePath = '/finance/live/me'
export const myPayslipsPath = mePath + '?tab=payslips'
export const ownPayslipPath = (id: string) => mePath + '/payslips/' + encodeURIComponent(id)
export const reviewPath = '/finance/live/cash/receipts?tab=review'
export const ownApi = '/api/v1/finance/me/receipts'
export const reviewApi = '/api/v1/finance/expense-review'
export const payslipApi = '/api/v1/finance/me/payslips'

export function useEmployeeReceipts(staff: boolean, page: number, id?: string) {
  const base = staff ? reviewApi : ownApi
  return useScopedFinanceRead(['employeeReceipts', base, page, id], base, EmployeeReceiptPageSchema, {
    audience: staff ? 'books' : 'employee',
    headers: id ? { [EMPLOYEE_RECEIPT_HISTORY_HEADER]: '1' } : undefined,
    params: { page, id },
    renewal: 'keep-current',
    scopeError: 'scope',
  })
}

const reviewCount = z.object({
  organizationId: z.string().uuid(), teamId: z.string().uuid(), pending: z.number().int().nonnegative(),
})

export function usePendingReceiptReviews(enabled: boolean) {
  const query = useScopedFinanceRead(['employeeReceiptReviewCount'], reviewApi + '/count', reviewCount, {
    enabled, scopeError: 'scope',
  })
  return { ...query, data: query.data?.pending }
}

const payslips = z.object({
  organizationId: z.string(), teamId: z.string(), available: z.boolean(),
  verifiedUntil: z.string().datetime().nullable(),
  rows: z.object({
    id: z.string().uuid(), startOn: z.string(), endOn: z.string(),
    payOn: z.string(), adjustment: z.boolean()
  }).array(),
})

export const useOwnPayslips = (enabled: boolean) => useScopedFinanceRead(
  ['employeePayslips'], payslipApi, payslips, { audience: 'employee', enabled, renewal: 'retire', scopeError: 'scope' },
)

export const useOwnPayslip = (id: string | undefined, enabled: boolean) => useScopedFinanceRead(
  ['employeePayslip', id],
  `${payslipApi}/${encodeURIComponent(id ?? '')}/detail`,
  PayrollOwnPayslipSchema,
  { audience: 'employee', enabled: enabled && z.string().uuid().safeParse(id).success, renewal: 'retire', scopeError: 'scope' },
)
