import { FinanceCashRecoveryCapabilitySchema, FinanceCashRecoveryResultSchema } from '@nessie/schemas/finance-cash-recovery'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useFinancePageAdmission, useFinancePageRead } from '../finance-page-read'

const endpoint = '/api/v1/finance/cash/operations'
export const cashRecoveryPath = '/finance/live/cash/operations'

export function useCashRecoveryCapability(enabled = true) {
  const api = useApiClient()
  const { organizationId, teamId } = useFinancePageAdmission()
  return useFinancePageRead(['cash-operation-recovery'], async () => {
    const result = FinanceCashRecoveryCapabilitySchema.parse(await api.get(endpoint + '/capability'))
    if (result.organizationId !== organizationId || result.teamId !== teamId) throw new Error('Finance scope mismatch')
    return result
  }, enabled)
}

export function useCashRecoveryOperation(key: string | undefined, enabled: boolean) {
  const api = useApiClient()
  const { organizationId, teamId } = useFinancePageAdmission()
  return useFinancePageRead(['cash-operation', key], async () => {
    const result = FinanceCashRecoveryResultSchema.parse(await api.get(endpoint + '/' + key))
    if (result.key !== key || result.organizationId !== organizationId || result.teamId !== teamId)
      throw new Error('Finance operation scope mismatch')
    return result
  }, enabled && Boolean(key))
}
