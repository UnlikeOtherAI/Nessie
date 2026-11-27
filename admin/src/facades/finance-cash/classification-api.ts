import type { ApiClient } from '@nessie/client-core'
import { FinanceCashClassificationSchema, FinanceCashLabelsSchema,
  type FinanceCashClassificationCommand, type FinanceCashLabelCommand } from '@nessie/schemas/finance-cash-classification'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useFinancePageAdmission, useFinancePageRead } from '../finance-page-read'
import { submitCashOperation } from './api'

const labelsPath = '/api/finance/cash/labels'
const classificationPath = (entryId: string) => '/api/finance/cash/transactions/' + encodeURIComponent(entryId) + '/classification'

export function useCashLabels(enabled = true) {
  const api = useApiClient()
  const admission = useFinancePageAdmission()
  return useFinancePageRead(['cash-labels'], async () => {
    const result = FinanceCashLabelsSchema.parse(await api.get(labelsPath))
    if (result.organizationId !== admission.organizationId || result.teamId !== admission.teamId)
      throw new Error('Cash labels scope mismatch')
    return result
  }, enabled, { renewInPlace: true })
}

export function useCashClassification(entryId: string, before?: number) {
  const api = useApiClient()
  const admission = useFinancePageAdmission()
  const path = classificationPath(entryId) + '?attribution=true' + (before === undefined ? '' : '&before=' + before)
  return useFinancePageRead(['cash-classification', entryId, before ?? null], async () => {
    const result = FinanceCashClassificationSchema.parse(await api.get(path))
    if (result.organizationId !== admission.organizationId || result.teamId !== admission.teamId
      || result.entryId !== entryId.toLowerCase()) throw new Error('Cash classification scope mismatch')
    return result
  }, true, { renewInPlace: true })
}

export const submitCashLabel = (api: ApiClient, command: FinanceCashLabelCommand, canUse: () => boolean) =>
  submitCashOperation(api, labelsPath, 'classification', command, canUse)
export const submitCashClassification = (api: ApiClient, entryId: string, command: FinanceCashClassificationCommand,
  canUse: () => boolean) => submitCashOperation(api, classificationPath(entryId), 'classification', command, canUse)
