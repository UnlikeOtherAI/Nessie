import { markCashOperation } from './uncertain-operations'
import type { ApiClient } from '@nessie/client-core'
import { ApiClientError } from '@nessie/client-core'
import { FINANCE_STATEMENT_MAX_BYTES, FinanceCashPageSchema, FinanceCashResultSchema, FinanceCashStatementInputSchema,
  FinanceCashStatementReviewSchema, FinanceCashSupplierConflictSchema, type FinanceCashCommand,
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
    const result = FinanceCashPageSchema.parse(await api.get('/api/v1/finance/cash?' + params))
    if (result.organizationId !== admission.organizationId || result.teamId !== admission.teamId ||
      result.area !== area || result.page !== page ||
      (area === 'reconciliation' && filters.accountId && result.selectedAccount?.id !== filters.accountId) ||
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
  submitCashOperation(api, '/api/v1/finance/cash', 'cash', command, canUse)

export function submitCashOperation(api: ApiClient, path: string, operation: string,
  command: object, canUse: () => boolean) {
  return submitFinanceOperation(api, path, operation, command, canUse, value => FinanceCashResultSchema.parse(value))
}

export async function submitFinanceOperation<Result extends { key: string }>(
  api: ApiClient, path: string, operation: string, command: object,
  canUse: () => boolean, parse: (value: unknown) => Result,
) {
  const scope = readTeamContentContext()
  return runInAdmittedTeamContent(scope, async () => {
    const input = path === '/api/v1/finance/cash' ? command : [path, command]
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(input)))
    const digest = Array.from(new Uint8Array(hash), value => value.toString(16).padStart(2, '0')).join('')
    const slot = scopedContentStorageKey('finance:' + operation + ':' + digest, scope)
    if (!slot || !canUse()) throw new Error('unavailable')
    const saved = z.string().uuid().safeParse(readStored(slot))
    const key = saved.success ? saved.data : crypto.randomUUID()
    if (!saved.success && !writeStored(slot, key)) throw new Error('storage')
    const recoverable = ['cash', 'payables', 'classification', 'reporting'].includes(operation)
    if (recoverable) markCashOperation(scope, key, true)
    let result: Result
    try {
      result = parse(await api.post(path, { key, command }))
      if (result.key !== key) throw new Error('unavailable')
    } catch (error) {
      if (recoverable && !saved.success && error instanceof ApiClientError && error.status >= 400 && error.status < 500
        && error.status !== 408) markCashOperation(scope, key, false)
      throw error
    }
    if (recoverable) markCashOperation(scope, key, false)
    // The write is saved. Page reads renew and retire while it is in flight; only a team change
    // (checked by runInAdmittedTeamContent) discards the receipt.
    removeStored(slot)
    return result
  })
}
export async function bankStatementInput(values: { accountId: string; endDate: string; closingAmount: string },
  source: { file: File } | { text: string }): Promise<FinanceCashStatementInput> {
  if ('file' in source && (source.file.size > FINANCE_STATEMENT_MAX_BYTES || !/\.csv$/i.test(source.file.name)))
    throw new Error('fileType')
  const bytes = 'file' in source ? new Uint8Array(await source.file.arrayBuffer()) : new TextEncoder().encode(source.text)
  if (bytes.length === 0 || bytes.length > FINANCE_STATEMENT_MAX_BYTES) throw new Error('fileType')
  const chunks: string[] = []
  for (let i = 0; i < bytes.length; i += 8192) chunks.push(String.fromCharCode(...bytes.subarray(i, i + 8192)))
  return FinanceCashStatementInputSchema.parse({ ...values, filename: 'file' in source ? source.file.name : null,
    original: btoa(chunks.join('')) })
}

export async function reviewBankStatement(api: ApiClient, input: FinanceCashStatementInput,
  binding: { organizationId: string; teamId: string }, canUse: () => boolean) {
  const scope = readTeamContentContext()
  return runInAdmittedTeamContent(scope, async () => {
    if (!canUse()) throw new Error('unavailable')
    const result = FinanceCashStatementReviewSchema.parse(await api.post('/api/v1/finance/cash/statements/review', input))
    if (result.organizationId !== binding.organizationId || result.teamId !== binding.teamId
      || result.accountId !== input.accountId)
      throw new Error('unavailable')
    return result
  })
}

export const cashErrorKey = (e: unknown) => {
  if (e instanceof ApiClientError) {
    if (e.code === 'FINANCE_CASH_DUPLICATE_RECEIPT') return 'duplicateReceipt'
    if (e.code === 'FINANCE_CASH_DUPLICATE_SUPPLIER') return 'duplicateSupplier'
    if (e.code === 'FINANCE_CASH_SUPPLIER_REFERENCE_CONFLICT') return 'supplierReferenceConflict'
    if (e.code === 'FINANCE_CASH_MATCHED_RECEIPT') return 'matchedReceipt'
    if (e.code === 'FINANCE_CASH_RECEIPT_LINE_TOTAL') return 'receiptLineTotal'
    if (e.code === 'FINANCE_CASH_RECEIPT_UPGRADE_REQUIRED') return 'receiptLines.upgradeRequired'
    if (e.code === 'FINANCE_CASH_RECEIPT_CURRENCY') return 'receiptCurrency'
    if (e.code === 'FINANCE_CASH_RECEIPT_FILE') return 'receiptFile'
    if (e.code === 'STORAGE_QUOTA_EXCEEDED' || e.code === 'FINANCE_CASH_STORAGE_QUOTA') return 'storageQuota'
    if (e.code === 'FINANCE_CASH_RECEIPT_CREDITS') return 'receiptCredits'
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
  if (e instanceof Error && e.message === 'receiptFile') return 'receiptFile'
  if (e instanceof z.ZodError || (e instanceof Error && e.message === 'invalid')) return 'invalid'
  return 'unavailable'
}

export function conflictingCashSupplier(
  error: unknown, scope: { organizationId?: string | null; teamId?: string | null },
) {
  if (!(error instanceof ApiClientError)) return
  const kind = cashErrorKey(error)
  if (kind !== 'duplicateSupplier' && kind !== 'supplierReferenceConflict') return
  const match = FinanceCashSupplierConflictSchema.safeParse(error.details)
  if (match.success && scope.organizationId === match.data.organizationId && scope.teamId === match.data.teamId)
    return match.data.supplierId
}
