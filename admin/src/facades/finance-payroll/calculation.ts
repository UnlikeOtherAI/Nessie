import { PayrollApplyRequestSchema, PayrollCountryFactsSchema, PayrollCountryFactsWriteSchema, PayrollPreviewSchema,
  type PayrollFactValues } from '@nessie/schemas/finance-payroll-live'
import { PayrollReceiptSchema } from '@nessie/schemas/finance-payroll-records'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useFinancePageRead } from '../finance-page-read'
import { payrollApi } from './api'

const factsPath = (workerId: string) => payrollApi + '/people/' + encodeURIComponent(workerId) + '/country-facts'
export function usePayrollFacts(workerId: string, asOf: string, enabled: boolean) {
  const api = useApiClient()
  return useFinancePageRead(['payroll-facts', workerId, asOf], async () => {
    const result = PayrollCountryFactsSchema.parse(await api.get(factsPath(workerId) + '?asOf=' + encodeURIComponent(asOf)))
    if (result.asOf !== asOf) throw new Error('date')
    return result
  }, !!asOf && enabled)
}

export function useSaveFacts(workerId: string) {
  const api = useApiClient()
  return (facts: { effectiveFrom: string; country: string; policyVersion: string; source: string;
    expectedRevision: string; values: PayrollFactValues }) => api.post(factsPath(workerId),
      PayrollCountryFactsWriteSchema.parse(facts))
}
export function useCalculatePay(runId: string, workerId: string) {
  const api = useApiClient()
  const path = payrollApi + '/runs/' + encodeURIComponent(runId) + '/people/' + encodeURIComponent(workerId) + '/calculation'
  return {
    preview: async (expectedVersion: number) => PayrollPreviewSchema.parse(await api.post(path + '/preview', { expectedVersion })),
    apply: async (expectedVersion: number, previewToken: string, key: string) => {
      const receipt = PayrollReceiptSchema.parse(await api.post(path + '/apply',
        PayrollApplyRequestSchema.parse({ expectedVersion, previewToken, key })))
      if (receipt.key !== key) throw new Error('receipt')
      return receipt
    },
  }
}
