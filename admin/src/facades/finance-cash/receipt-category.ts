import type { ApiClient } from '@nessie/client-core'
import { skipToken, useQuery, type QueryClient } from '@tanstack/react-query'
import { FinanceCashReceiptCategorySchema } from '@nessie/schemas/finance-cash-receipt-category'
import { isCurrentTeamContent, readTeamContentContext, runInAdmittedTeamContent,
  type TeamContentContext } from '../../lib/team-content-context'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { useFinancePageAdmission, useFinancePageRead } from '../finance-page-read'

const receiptPath = (id: string) => '/api/v1/finance/cash/receipts/' + encodeURIComponent(id)
const uploadSuggestionKey = (id: string, scope: TeamContentContext) =>
  ['cashReceiptUploadSuggestion', scope.generation, id] as const

/** This observer never dispatches a request. Only a successful, opted-in upload starts one. */
export function useCashReceiptUploadSuggestion(id: string) {
  const scope = useTeamContentContext()
  return useQuery({
    queryKey: uploadSuggestionKey(id, scope),
    queryFn: skipToken,
  })
}

export function startCashReceiptUploadSuggestion(client: QueryClient, api: ApiClient, id: string,
  scope: TeamContentContext) {
  if (!isCurrentTeamContent(scope)) return
  const key = uploadSuggestionKey(id, scope)
  const existing = client.getQueryState(key)
  if (existing && (existing.fetchStatus !== 'idle' || existing.status !== 'pending')) return
  void client.fetchQuery({
    queryKey: key, networkMode: 'always', retry: false,
    queryFn: async () => {
      await requestCashReceiptSuggestion(api, id, false, () => isCurrentTeamContent(scope))
      return true
    },
  }).catch(() => undefined)
}

/** The category view of one receipt revision; a changed receipt is read afresh. */
export function useCashReceiptCategory(id: string, revision: number | undefined) {
  const api = useApiClient()
  const admission = useFinancePageAdmission()
  return useFinancePageRead(['cashReceiptCategory', id, revision ?? null], async () => {
    const result = FinanceCashReceiptCategorySchema.parse(await api.get(receiptPath(id) + '/category'))
    if (result.organizationId !== admission.organizationId || result.teamId !== admission.teamId
      || result.receiptId !== id) throw new Error('Cash receipt category scope mismatch')
    return result
  }, revision !== undefined)
}

/** Ask for a reading. The saved category view is read afterwards, so only the request itself is awaited. */
export async function requestCashReceiptSuggestion(api: ApiClient, id: string, retry: boolean,
  canUse: () => boolean) {
  return runInAdmittedTeamContent(readTeamContentContext(), async () => {
    if (!canUse()) return
    await api.post(receiptPath(id) + '/category-suggestion', { retry, allowImageProcessing: true })
  })
}
