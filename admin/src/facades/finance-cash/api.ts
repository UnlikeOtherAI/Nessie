import type { ApiClient } from '@nessie/client-core'
import { ApiClientError } from '@nessie/client-core'
import { FinanceCashPageSchema, FinanceCashResultSchema, FinanceCashStatementReviewSchema, type FinanceCashCommand,
  type FinanceCashArea, type FinanceCashStatementInput } from '@nessie/schemas/finance-cash'
import { z } from 'zod'
import { readStored, removeStored, writeStored } from '../../lib/draft-storage'
import { readTeamContentContext, runInAdmittedTeamContent, scopedContentStorageKey } from '../../lib/team-content-context'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useFinancePageAdmission, useFinancePageRead } from '../finance-page-read'

export function useCashPage(
  area: FinanceCashArea, page = 1, search = '', filters: Record<string, string> = {}, enabled = true,
) {
  const api = useApiClient()
  const admission = useFinancePageAdmission()
  const params = new URLSearchParams({ ...filters, area, page: String(page), search }).toString()
  return useFinancePageRead(['cash', params], async () => {
    const result = FinanceCashPageSchema.parse(await api.get('/api/finance/cash?' + params))
    if (result.organizationId !== admission.organizationId || result.teamId !== admission.teamId ||
      result.area !== area || result.page !== page ||
      (area === 'templates' && filters.templateId && (result.rows.length !== 1 || result.rows[0]?.id !== filters.templateId)) ||
      (area === 'schedules' && filters.scheduleId && (result.rows.length !== 1 || result.rows[0]?.id !== filters.scheduleId)) ||
      (area === 'transactions' && (filters.entryId ? result.selectedEntry?.id !== filters.entryId ||
        (filters.accountId && result.selectedEntry.accountId !== filters.accountId)
        : filters.accountId && result.selectedAccount?.id !== filters.accountId))) throw new Error('Cash book scope mismatch')
    return result
  }, enabled)
}

/** A lost response can be retried after reload. Only the command digest and an opaque key live on the device. */
export const submitCash = (api: ApiClient, command: FinanceCashCommand, canUse: () => boolean) =>
  submitCashOperation(api, '/api/finance/cash', 'cash', command, canUse)

export async function submitCashOperation(api: ApiClient, path: string, operation: string,
  command: object, canUse: () => boolean) {
  const scope = readTeamContentContext()
  return runInAdmittedTeamContent(scope, async () => {
    const input = path === '/api/finance/cash' ? command : [path, command]
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(input)))
    const digest = Array.from(new Uint8Array(hash), value => value.toString(16).padStart(2, '0')).join('')
    const slot = scopedContentStorageKey('finance:' + operation + ':' + digest, scope)
    if (!slot || !canUse()) throw new Error('unavailable')
    const saved = z.string().uuid().safeParse(readStored(slot))
    const key = saved.success ? saved.data : crypto.randomUUID()
    if (!saved.success && !writeStored(slot, key)) throw new Error('storage')
    const result = FinanceCashResultSchema.parse(await api.post(path, { key, command }))
    if (result.key !== key) throw new Error('unavailable')
    if (!canUse()) throw new Error('unavailable')
    removeStored(slot)
    return result
  })
}
export async function reviewBankStatement(api: ApiClient, input: FinanceCashStatementInput,
  binding: { organizationId: string; teamId: string }, canUse: () => boolean) {
  const scope = readTeamContentContext()
  return runInAdmittedTeamContent(scope, async () => {
    if (!canUse()) throw new Error('unavailable')
    const result = FinanceCashStatementReviewSchema.parse(await api.post('/api/finance/cash/statements/review', input))
    if (!canUse() || result.organizationId !== binding.organizationId || result.teamId !== binding.teamId
      || result.accountId !== input.accountId)
      throw new Error('unavailable')
    return result
  })
}

export const cashErrorKey = (e: unknown) => {
  if (e instanceof ApiClientError) {
    if (e.code === 'FINANCE_CASH_DUPLICATE_RECEIPT') return 'duplicateReceipt'
    if (e.code === 'FINANCE_CASH_MATCHED_RECEIPT') return 'matchedReceipt'
    if (e.code === 'FINANCE_CASH_RECEIPT_CURRENCY') return 'receiptCurrency'
    if (e.status === 401 || e.status === 403) return 'denied'
    switch (e.code) {
      case 'FINANCE_CASH_CLOSED_PERIOD': return 'closedPeriod'
      case 'FINANCE_CASH_ACCOUNT_ARCHIVED': return 'accountArchived'
      case 'FINANCE_CASH_ACCOUNT_HAS_SCHEDULES': return 'accountHasSchedules'
      case 'FINANCE_CASH_MATCHED_ENTRY': return 'matchedEntry'
      case 'FINANCE_CASH_REVERSED_ENTRY': return 'reversedEntry'
      case 'FINANCE_CASH_NOT_FOUND': return 'recordMissing'
    }
    if (e.status === 409 || e.status === 404) return 'conflict'
    if (e.status === 400 || e.status === 413) return 'invalid'
  }
  if (e instanceof z.ZodError || (e instanceof Error && e.message === 'invalid')) return 'invalid'
  return 'unavailable'
}
