import { z } from 'zod'
import { ApiClientError } from '@nessie/client-core'
import {
  PayrollAccessSchema, PayrollCommandSchema, PayrollDetailSchema, PayrollHomeSchema,
  PayrollStaffPayslipSchema, PayrollReceiptSchema, type PayrollCommand,
} from '@nessie/schemas/finance-payroll-records'
import { readTeamContentContext, runInAdmittedTeamContent } from '../../lib/team-content-context'
import { readExportBytes, saveDownloadBlob } from '../../lib/uploads'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useFinancePageAdmission, useFinancePageRead } from '../finance-page-read'
import { submitFinanceOperation } from '../finance-cash/api'

export const payrollApi = '/api/finance/payroll'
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
    const period = PayrollDetailSchema.parse(await api.get(payrollApi + '/periods/' + encodeURIComponent(id!)))
    if (period.id !== id) throw new Error('period')
    return period
  }, enabled && payrollId(id))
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
  error instanceof ApiClientError && error.code === 'FINANCE_PAYROLL_OWN_PAYSLIP'

export function payrollError(error: unknown) {
  if (error instanceof ApiClientError) {
    if (error.status === 401 || error.status === 403) return 'denied'
    if (error.code === 'FINANCE_PAYROLL_EXCLUSION_HAS_TIME') return 'exclusionHasTime'
    if (error.code === 'FINANCE_PAYROLL_INCOMPLETE') return 'incomplete'
    if (error.status === 409) return 'changed'
    if (error.status === 404) return 'notFound'
    if (error.status === 400 || error.status === 422) return 'invalid'
  }
  return error instanceof z.ZodError ? 'invalid' : 'unconfirmed'
}

export async function downloadPayrollPaymentList(id: string, version: number, token: string | null, canUse: () => boolean) {
  const context = readTeamContentContext()
  await runInAdmittedTeamContent(context, async () => {
    if (!canUse()) throw new Error('denied')
    const path = payrollApi + '/periods/' + encodeURIComponent(id) + '/payment-list'
    const bytes = Uint8Array.from(await readExportBytes(path, token, 32 * 1024 * 1024, context))
    if (!canUse()) throw new Error('denied')
    const filename = 'payroll-payments-' + id + '-v' + version + '.csv'
    await saveDownloadBlob(new Blob([bytes], { type: 'text/csv' }), filename, context)
  })
}
