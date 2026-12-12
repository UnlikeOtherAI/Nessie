import { FinanceTeamAccessSchema } from '@nessie/schemas/finance-cash'
import { PayrollSetupWorkspaceSchema } from '@nessie/schemas/finance-payroll-setup'
import { useApiClient } from '../providers/ApiClientProvider'
import { useFinancePageAdmission, useFinancePageRead } from './finance-page-read'

export const payrollSetupApiPath = '/api/v1/finance/payroll/setup'

export function useFinanceTeamAccess(enabled = true) {
  const api = useApiClient()
  const { teamId } = useFinancePageAdmission()
  return useFinancePageRead(['team-access'], async () => {
    const data = FinanceTeamAccessSchema.parse(await api.get('/api/v1/finance/access'))
    if (data.teamId !== teamId) throw new Error('Finance team changed')
    return data
  }, enabled)
}

export function useFinancePayrollSetup(enabled = true) {
  const api = useApiClient()
  const { organizationId, teamId } = useFinancePageAdmission()
  return useFinancePageRead(['payroll-setup'], async () => {
    const data = PayrollSetupWorkspaceSchema.parse(await api.get(payrollSetupApiPath))
    if (data.teamId !== teamId || data.organizationId !== organizationId) throw new Error('Payroll scope mismatch')
    return data
  }, enabled)
}
