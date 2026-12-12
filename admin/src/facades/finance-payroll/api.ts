import { z } from 'zod'
import { ApiClientError } from '@nessie/client-core'
import {
  PayrollAccessSchema, PayrollCommandSchema, PayrollDatedTermsImpactSchema, PayrollDetailSchema, PayrollHomeSchema,
  PAYROLL_REPORTING_TIMEZONE_HEADER, PayrollStaffPayslipSchema, PayrollReceiptSchema, PayrollTermImpactSchema,
  type PayrollCommand,
} from '@nessie/schemas/finance-payroll-records'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useFinancePageAdmission, useFinancePageRead } from '../finance-page-read'
import { submitFinanceOperation } from '../finance-cash/api'

export const payrollApi = '/api/v1/finance/payroll'
export const payrollPath = '/finance/live/payroll'
export const personPath = (id: string) => payrollPath + '/people/' + encodeURIComponent(id)
export const runPath = (id: string) => payrollPath + '/runs/' + encodeURIComponent(id)
export const payrollId = (value?: string) => z.string().uuid().safeParse(value).success

function usePayrollIndex<Output extends { teamId: string; organizationId: string }>(
  path: string, parse: (data: unknown) => Output, enabled: boolean,
) {
  const api = useApiClient()
  const team = useFinancePageAdmission()
  return useFinancePageRead(['payroll', path], async () => {
    const result = parse(await api.get(payrollApi + path))
    if (result.teamId !== team.teamId || result.organizationId !== team.organizationId) throw new Error('scope')
    return result
  }, enabled)
}

export const usePayrollAccess = () => usePayrollIndex('/access', value => PayrollAccessSchema.parse(value), true)
export const usePayrollHome = (enabled: boolean) => usePayrollIndex('', value => PayrollHomeSchema.parse(value), enabled)

export function usePayrollRun(id: string | undefined, enabled: boolean) {
  const api = useApiClient()
  return useFinancePageRead(['payroll-period', id], async () => {
    const period = await api.get(payrollApi + '/periods/' + encodeURIComponent(id!), PayrollDetailSchema,
      { [PAYROLL_REPORTING_TIMEZONE_HEADER]: '1' })
    if (period.id !== id) throw new Error('period')
    return period
  }, enabled && payrollId(id))
}

export function usePayrollDatedTermsImpact(employeeId: string, effectiveOn: string, enabled: boolean) {
  const api = useApiClient()
  return useFinancePageRead(['payroll-dated-terms-impact', employeeId, effectiveOn], async () => {
    const path = '/people/' + encodeURIComponent(employeeId) + '/terms/impact?effectiveOn=' + encodeURIComponent(effectiveOn)
    const result = PayrollDatedTermsImpactSchema.parse(await api.get(payrollApi + path))
    if (result.employeeId !== employeeId || result.effectiveOn !== effectiveOn) throw new Error('terms')
    return result
  }, enabled && z.string().date().safeParse(effectiveOn).success)
}

export function usePayrollTermImpact(employeeId: string, termId: string | undefined, enabled: boolean,
  effectiveOn?: string) {
  const api = useApiClient()
  return useFinancePageRead(['payroll-term-impact', employeeId, termId, effectiveOn], async () => {
    const path = '/people/' + encodeURIComponent(employeeId) + '/terms/' + encodeURIComponent(termId!) + '/impact'
    const query = effectiveOn ? '?effectiveOn=' + encodeURIComponent(effectiveOn) : ''
    const result = PayrollTermImpactSchema.parse(await api.get(payrollApi + path + query))
    if (result.employeeId !== employeeId || result.termId !== termId) throw new Error('terms')
    return result
  }, enabled && payrollId(termId))
}

export function usePayrollSlip(id: string | undefined, enabled: boolean) {
  const api = useApiClient()
  return useFinancePageRead(['payroll-payslip', id], async () => {
    const slip = PayrollStaffPayslipSchema.parse(await api.get(payrollApi + '/payslips/' + encodeURIComponent(id!)))
    if (slip.entry.id !== id) throw new Error('payslip')
    return slip
  }, enabled && payrollId(id))
}

export function usePayrollWriter() {
  const api = useApiClient()
  return (command: PayrollCommand, canUse: () => boolean) =>
    submitFinanceOperation(api, payrollApi + '/commands', 'payroll', PayrollCommandSchema.parse(command),
      canUse, value => PayrollReceiptSchema.parse(value))
}

export const ownPayrollSlipRefusal = (error: unknown) =>
  error instanceof ApiClientError && (error.code === 'FINANCE_PAYROLL_OWN_PAYSLIP' ? 'own'
    : error.code === 'FINANCE_PAYROLL_RECIPIENT_CHANGED' ? 'changed' : null)

export function payrollError(error: unknown) {
  if (error instanceof ApiClientError) {
    if (error.status === 401 || error.status === 403) return 'denied'
    if (error.code === 'FINANCE_PAYROLL_EXCLUSION_HAS_TIME') return 'exclusionHasTime'
    if (error.code === 'FINANCE_PAYROLL_INCOMPLETE') return 'incomplete'
    if (error.code === 'FINANCE_PAYROLL_MEMBER_LINKED') return 'memberAlreadyLinked'
    if (error.status === 409) return 'changed'
    if (error.status === 404) return 'notFound'
    if (error.status === 400 || error.status === 422) return 'invalid'
  }
  return error instanceof z.ZodError ? 'invalid' : 'unconfirmed'
}
