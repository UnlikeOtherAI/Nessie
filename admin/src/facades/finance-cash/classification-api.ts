import type { ApiClient } from '@nessie/client-core'
import {
  FinanceCashClassificationSchema, FinanceCashLabelsSchema,
  type FinanceCashClassificationCommand, type FinanceCashLabelCommand,
} from '@nessie/schemas/finance-cash-classification'
import { useScopedFinanceRead } from '../finance-shared/read'
import { submitCashOperation } from './api'

const labelsPath = '/api/v1/finance/cash/labels'
const classificationPath = (entryId: string) => '/api/v1/finance/cash/transactions/' + encodeURIComponent(entryId) + '/classification'

export const useCashLabels = (enabled = true) => useScopedFinanceRead(
  ['cash-labels'], labelsPath, FinanceCashLabelsSchema, { enabled, scopeError: 'Cash labels scope mismatch' },
)

export const useCashClassification = (entryId: string, before?: number) => useScopedFinanceRead(
  ['cash-classification', entryId, before ?? null],
  classificationPath(entryId),
  FinanceCashClassificationSchema,
  {
    params: { attribution: 'names', before },
    scopeError: 'Cash classification scope mismatch',
    verify: result => result.entryId === entryId.toLowerCase(),
  },
)

export const submitCashLabel = (api: ApiClient, command: FinanceCashLabelCommand, canUse: () => boolean) =>
  submitCashOperation(api, labelsPath, 'classification', command, canUse)
export const submitCashClassification = (api: ApiClient, entryId: string, command: FinanceCashClassificationCommand,
  canUse: () => boolean) => submitCashOperation(api, classificationPath(entryId), 'classification', command, canUse)
