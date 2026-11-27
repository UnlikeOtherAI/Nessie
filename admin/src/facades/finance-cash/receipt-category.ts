import type { ApiClient } from '@nessie/client-core'
import { FinanceCashReceiptCategorySchema } from '@nessie/schemas/finance-cash-receipt-category'
import { readTeamContentContext, runInAdmittedTeamContent } from '../../lib/team-content-context'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useFinancePageAdmission, useFinancePageRead } from '../finance-page-read'

const receiptPath = (id: string) => '/api/finance/cash/receipts/' + encodeURIComponent(id)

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
