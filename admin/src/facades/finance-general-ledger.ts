import type { z } from 'zod'
import { ApiClientError } from '@nessie/client-core'
import { GENERAL_LEDGER_PATH, GeneralLedgerCloseReviewSchema, GeneralLedgerHistorySchema, GeneralLedgerJournalSchema,
  GeneralLedgerReceiptSchema,
  GeneralLedgerSourcePageSchema, GeneralLedgerWorkspaceSchema, GeneralLedgerCounterpartsSchema,
  type GeneralLedgerCommand, type GeneralLedgerSourceRef } from '@nessie/schemas/finance-general-ledger'
import { useApiClient } from '../providers/ApiClientProvider'
import { submitFinanceOperation } from './finance-cash/api'
import { useFinancePageAdmission, useFinancePageRead } from './finance-page-read'

const base = '/api/v1/finance/general-ledger'
export const generalLedgerPath = GENERAL_LEDGER_PATH

function useLedgerRead<S extends z.ZodType<{ organizationId: string; teamId: string }>>(
  path: string, schema: S, enabled = true,
) {
  const api = useApiClient()
  const admission = useFinancePageAdmission()
  return useFinancePageRead(['general-ledger', path], async () => {
    const result = schema.parse(await api.get(base + path)) as z.output<S>
    if (result.organizationId !== admission.organizationId || result.teamId !== admission.teamId)
      throw new Error('General ledger scope mismatch')
    return result
  }, enabled)
}

export const useGeneralLedger = () => useLedgerRead('', GeneralLedgerWorkspaceSchema)
export const useGeneralLedgerCloseReview = (until?: string) => useLedgerRead(
  '/close-review?' + new URLSearchParams({ until: until ?? '' }), GeneralLedgerCloseReviewSchema, Boolean(until),
)
export const useGeneralLedgerHistory = (params: string, enabled: boolean) =>
  useLedgerRead('/history?' + params, GeneralLedgerHistorySchema, enabled)
export const useGeneralLedgerJournal = (id: string, throughSequence?: string) => useLedgerRead(
  '/journals/' + encodeURIComponent(id) + (throughSequence ? '?' + new URLSearchParams({ throughSequence }) : ''),
  GeneralLedgerJournalSchema,
)
export const useGeneralLedgerSources = (params: string, enabled: boolean) =>
  useLedgerRead('/sources?' + params, GeneralLedgerSourcePageSchema, enabled)
export const useGeneralLedgerCounterparts = (ref: GeneralLedgerSourceRef | undefined) =>
  useLedgerRead('/sources/' + ref?.kind + '/' + ref?.id + '/counterparts', GeneralLedgerCounterpartsSchema, Boolean(ref))

export function useGeneralLedgerSubmit() {
  const api = useApiClient()
  return (command: GeneralLedgerCommand, canUse: () => boolean) =>
    submitFinanceOperation(api, base, 'general-ledger', command, canUse, value => GeneralLedgerReceiptSchema.parse(value))
}

const errors = {
  FINANCE_GL_CLOSED: 'closed', FINANCE_GL_UNBALANCED: 'unbalanced', FINANCE_GL_INVALID: 'invalid',
  FINANCE_GL_CONFLICT: 'conflict', FINANCE_GL_UNMAPPED: 'unmapped', FINANCE_GL_NOT_FOUND: 'missing',
} as const
export const generalLedgerError = (error: unknown) => {
  if (error instanceof ApiClientError) {
    if (error.status === 403 || error.status === 401) return 'denied'
    if (error.code && Object.hasOwn(errors, error.code)) return errors[error.code as keyof typeof errors]
  }
  return 'unavailable'
}
