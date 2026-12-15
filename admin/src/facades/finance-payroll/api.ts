import { z } from 'zod'
import { ApiClientError } from '@nessie/client-core'
import {
  PAYROLL_REPORTING_TIMEZONE_HEADER, PayrollAccessSchema, PayrollCommandSchema, PayrollDatedTermsImpactSchema,
  PayrollDetailSchema, PayrollHomeSchema, PayrollReceiptSchema, PayrollStaffPayslipSchema, PayrollTermImpactSchema,
  type PayrollCommand,
} from '@nessie/schemas/finance-payroll-records'
import { useApiClient } from '../../providers/ApiClientProvider'
import { submitFinanceOperation } from '../finance-cash/api'
import { useFinanceGetRead, useScopedFinanceRead } from '../finance-shared/read'

export const payrollApi = '/api/v1/finance/payroll'
export const payrollPath = '/finance/live/payroll'
export const personPath = (id: string) => payrollPath + '/people/' + encodeURIComponent(id)
export const runPath = (id: string) => payrollPath + '/runs/' + encodeURIComponent(id)
export const payrollId = (value?: string) => z.string().uuid().safeParse(value).success

export const usePayrollAccess = () => useScopedFinanceRead(
  ['payroll', '/access'], payrollApi + '/access', PayrollAccessSchema, { scopeError: 'scope' },
)

export const usePayrollHome = (enabled: boolean) => useScopedFinanceRead(
  ['payroll', ''], payrollApi, PayrollHomeSchema, { enabled, scopeError: 'scope' },
)

export const usePayrollRun = (id: string | undefined, enabled: boolean) => useFinanceGetRead(
  ['payroll-period', id],
  `${payrollApi}/periods/${encodeURIComponent(id ?? '')}`,
  PayrollDetailSchema,
  {
    enabled: enabled && payrollId(id),
    headers: { [PAYROLL_REPORTING_TIMEZONE_HEADER]: '1' },
    scopeError: 'period',
    verify: period => period.id === id,
  },
)

export const usePayrollDatedTermsImpact = (
  employeeId: string, effectiveOn: string, enabled: boolean
) => useFinanceGetRead(
  ['payroll-dated-terms-impact', employeeId, effectiveOn],
  `${payrollApi}/people/${encodeURIComponent(employeeId)}/terms/impact`,
  PayrollDatedTermsImpactSchema,
  {
    enabled: enabled && z.string().date().safeParse(effectiveOn).success,
    params: { effectiveOn },
    scopeError: 'terms',
    verify: result => result.employeeId === employeeId && result.effectiveOn === effectiveOn,
  },
)

export const usePayrollTermImpact = (
  employeeId: string, termId: string | undefined, enabled: boolean, effectiveOn?: string,
) => useFinanceGetRead(
  ['payroll-term-impact', employeeId, termId, effectiveOn],
  `${payrollApi}/people/${encodeURIComponent(employeeId)}/terms/${encodeURIComponent(termId ?? '')}/impact`,
  PayrollTermImpactSchema,
  {
    enabled: enabled && payrollId(termId),
    params: { effectiveOn },
    scopeError: 'terms',
    verify: result => result.employeeId === employeeId && result.termId === termId,
  },
)

export const usePayrollSlip = (id: string | undefined, enabled: boolean) => useFinanceGetRead(
  ['payroll-payslip', id],
  `${payrollApi}/payslips/${encodeURIComponent(id ?? '')}`,
  PayrollStaffPayslipSchema,
  { enabled: enabled && payrollId(id), scopeError: 'payslip', verify: slip => slip.entry.id === id },
)

export function usePayrollWriter() {
  const api = useApiClient()
  return (command: PayrollCommand, canUse: () => boolean) =>
    submitFinanceOperation(api, payrollApi + '/commands', 'payroll', PayrollCommandSchema.parse(command),
      canUse, value => PayrollReceiptSchema.parse(value))
}

export const ownPayrollSlipRefusal = (error: unknown) =>
  error instanceof ApiClientError && (error.code === 'FINANCE_PAYROLL_OWN_PAYSLIP' ? 'own'
    : error.code === 'FINANCE_PAYROLL_RECIPIENT_CHANGED' ? 'changed' : null)

const PAYROLL_ERROR_CODES: Record<string, string> = {
  FINANCE_PAYROLL_EXCLUSION_HAS_TIME: 'exclusionHasTime',
  FINANCE_PAYROLL_INCOMPLETE: 'incomplete',
  FINANCE_PAYROLL_MEMBER_LINKED: 'memberAlreadyLinked',
}

export function payrollError(error: unknown): string {
  if (error instanceof ApiClientError) {
    if (error.status === 401 || error.status === 403) return 'denied'
    const key = error.code ? PAYROLL_ERROR_CODES[error.code] : undefined
    if (key) return key
    if (error.status === 409) return 'changed'
    if (error.status === 404) return 'notFound'
    if (error.status === 400 || error.status === 422) return 'invalid'
  }
  return error instanceof z.ZodError ? 'invalid' : 'unconfirmed'
}
