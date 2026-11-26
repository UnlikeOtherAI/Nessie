import type { ApiClient } from '@nessie/client-core'
import { ApiClientError } from '@nessie/client-core'
import { FinanceCashPageSchema, FinanceCashResultSchema, type FinanceCashCommand,
  type FinanceCashArea } from '@nessie/schemas/finance-cash'
import { z } from 'zod'
import { readStored, removeStored, writeStored } from '../../lib/draft-storage'
import { readTeamContentContext, runInAdmittedTeamContent, scopedContentStorageKey } from '../../lib/team-content-context'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useFinancePageAdmission, useFinancePageRead } from '../finance-page-read'

export function useCashPage(area: FinanceCashArea, page = 1, search = '', filters: Record<string, string> = {}) {
  const api = useApiClient()
  const admission = useFinancePageAdmission()
  const params = new URLSearchParams({ ...filters, area, page: String(page), search }).toString()
  return useFinancePageRead(['cash', params], async () => {
    const result = FinanceCashPageSchema.parse(await api.get('/api/finance/cash?' + params))
    if (result.organizationId !== admission.organizationId || result.teamId !== admission.teamId ||
      result.area !== area || result.page !== page) throw new Error('Cash book scope mismatch')
    return result
  }, true)
}

/** A lost response can be retried after reload. Only the command digest and an opaque key live on the device. */
export async function submitCash(api: ApiClient, command: FinanceCashCommand, canUse: () => boolean) {
  const scope = readTeamContentContext()
  return runInAdmittedTeamContent(scope, async () => {
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(command)))
    const digest = Array.from(new Uint8Array(hash), value => value.toString(16).padStart(2, '0')).join('')
    const slot = scopedContentStorageKey('finance:cash:' + digest, scope)
    if (!slot || !canUse()) throw new Error('unavailable')
    const saved = z.string().uuid().safeParse(readStored(slot))
    const key = saved.success ? saved.data : crypto.randomUUID()
    if (!saved.success && !writeStored(slot, key)) throw new Error('storage')
    const result = FinanceCashResultSchema.parse(await api.post('/api/finance/cash', { key, command }))
    if (result.key !== key) throw new Error('unavailable')
    removeStored(slot)
    return result.resultId
  })
}
export const cashErrorKey = (e: unknown) => {
  if (e instanceof ApiClientError) {
    if (e.code === 'FINANCE_CASH_DUPLICATE_RECEIPT') return 'duplicateReceipt'
    if (e.code === 'FINANCE_CASH_MATCHED_RECEIPT') return 'matchedReceipt'
    if (e.code === 'FINANCE_CASH_RECEIPT_CURRENCY') return 'receiptCurrency'
    if (e.status === 401 || e.status === 403) return 'denied'
    if (e.status === 409 || e.status === 404) return 'conflict'
    if (e.status === 400 || e.status === 413) return 'invalid'
  }
  if (e instanceof z.ZodError || (e instanceof Error && e.message === 'invalid')) return 'invalid'
  return 'unavailable'
}
