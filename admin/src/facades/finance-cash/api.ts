import type { ApiClient } from '@nessie/client-core'
import { ApiClientError } from '@nessie/client-core'
import {
  FINANCE_STATEMENT_MAX_BYTES, FinanceCashPageSchema, FinanceCashResultSchema, FinanceCashStatementInputSchema,
  FinanceCashStatementReviewSchema, FinanceCashSupplierConflictSchema, type FinanceCashArea,
  type FinanceCashCommand, type FinanceCashStatementInput,
} from '@nessie/schemas/finance-cash'
import { z } from 'zod'
import { readStored, removeStored, writeStored } from '../../lib/draft-storage'
import { readTeamContentContext, runInAdmittedTeamContent, scopedContentStorageKey } from '../../lib/team-content-context'
import { useScopedFinanceRead } from '../finance-shared/read'
import { financeBookOf } from '../finance-entities/book-scope'
import { markCashOperation } from './uncertain-operations'

export function useCashPage(
  area: FinanceCashArea, page = 1, search = '', filters: Record<string, string> = {}, enabled = true,
) {
  const params = new URLSearchParams({ ...filters, area, page: String(page), search }).toString()
  return useScopedFinanceRead(['cash', params], '/api/v1/finance/cash?' + params, FinanceCashPageSchema, {
    enabled,
    scopeError: 'Cash book scope mismatch',
    verify: result =>
      result.area === area && result.page === page
      && !(area === 'reconciliation' && filters.accountId && result.selectedAccount?.id !== filters.accountId)
      && !(area === 'templates' && filters.templateId && (result.rows.length !== 1 || result.rows[0]?.id !== filters.templateId))
      && !(area === 'schedules' && filters.scheduleId && (result.rows.length !== 1 || result.rows[0]?.id !== filters.scheduleId))
      && !(area === 'transactions' && (filters.entryId
        ? result.selectedEntry?.id !== filters.entryId
          || (filters.accountId && result.selectedEntry.accountId !== filters.accountId)
        : filters.accountId && result.selectedAccount?.id !== filters.accountId)),
  })
}

/** A lost response can be retried after reload. Only the command digest and an opaque key live on the device. */
export const submitCash = (api: ApiClient, command: FinanceCashCommand, canUse: () => boolean) =>
  submitCashOperation(api, '/api/v1/finance/cash', 'cash', command, canUse)

export const submitCashOperation = (
  api: ApiClient,
  path: string,
  operation: string,
  command: object,
  canUse: () => boolean,
) =>
  submitFinanceOperation(api, path, operation, command, canUse, value => FinanceCashResultSchema.parse(value))

export async function submitFinanceOperation<Result extends { key: string }>(
  api: ApiClient, path: string, operation: string, command: object,
  canUse: () => boolean, parse: (value: unknown) => Result,
) {
  const scope = readTeamContentContext()
  return runInAdmittedTeamContent(scope, async () => {
    // The same entry in two businesses is two commands, so a retry must never cross between them.
    const book = financeBookOf(api, path)
    const named = path === '/api/v1/finance/cash' ? command : [path, command]
    const input = book ? [{ entityId: book }, named] : named
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(input)))
    const digest = Array.from(new Uint8Array(hash), value => value.toString(16).padStart(2, '0')).join('')
    const slot = scopedContentStorageKey('finance:' + operation + ':' + digest, scope)
    if (!slot || !canUse()) throw new Error('unavailable')
    const saved = z.string().uuid().safeParse(readStored(slot))
    const key = saved.success ? saved.data : crypto.randomUUID()
    if (!saved.success && !writeStored(slot, key)) throw new Error('storage')
    const recoverable = ['cash', 'payables', 'classification', 'reporting'].includes(operation)
    if (recoverable) markCashOperation(scope, key, true, book)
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
    removeStored(slot)
    return result
  })
}

export async function bankStatementInput(
  values: { accountId: string; endDate: string; closingAmount: string },
  source: { file: File } | { text: string },
): Promise<FinanceCashStatementInput> {
  if ('file' in source && (source.file.size > FINANCE_STATEMENT_MAX_BYTES || !/\.csv$/i.test(source.file.name)))
    throw new Error('fileType')
  const bytes = 'file' in source ? new Uint8Array(await source.file.arrayBuffer()) : new TextEncoder().encode(source.text)
  if (bytes.length === 0 || bytes.length > FINANCE_STATEMENT_MAX_BYTES) throw new Error('fileType')
  const chunks: string[] = []
  for (let i = 0; i < bytes.length; i += 8192) chunks.push(String.fromCharCode(...bytes.subarray(i, i + 8192)))
  return FinanceCashStatementInputSchema.parse({
    ...values, filename: 'file' in source ? source.file.name : null, original: btoa(chunks.join('')),
  })
}

export async function reviewBankStatement(
  api: ApiClient, input: FinanceCashStatementInput,
  binding: { organizationId: string; teamId: string }, canUse: () => boolean,
) {
  return runInAdmittedTeamContent(readTeamContentContext(), async () => {
    if (!canUse()) throw new Error('unavailable')
    const result = FinanceCashStatementReviewSchema.parse(await api.post('/api/v1/finance/cash/statements/review', input))
    if (result.organizationId !== binding.organizationId
      || result.teamId !== binding.teamId
      || result.accountId !== input.accountId)
      throw new Error('unavailable')
    return result
  })
}

const CASH_ERROR_CODES: Record<string, string> = {
  FINANCE_CASH_DUPLICATE_RECEIPT: 'duplicateReceipt',
  FINANCE_CASH_DUPLICATE_SUPPLIER: 'duplicateSupplier',
  FINANCE_CASH_SUPPLIER_REFERENCE_CONFLICT: 'supplierReferenceConflict',
  FINANCE_CASH_MATCHED_RECEIPT: 'matchedReceipt',
  FINANCE_CASH_RECEIPT_LINE_TOTAL: 'receiptLineTotal',
  FINANCE_CASH_RECEIPT_UPGRADE_REQUIRED: 'receiptLines.upgradeRequired',
  FINANCE_CASH_RECEIPT_CURRENCY: 'receiptCurrency',
  FINANCE_CASH_RECEIPT_FILE: 'receiptFile',
  STORAGE_QUOTA_EXCEEDED: 'storageQuota',
  FINANCE_CASH_STORAGE_QUOTA: 'storageQuota',
  FINANCE_CASH_RECEIPT_CREDITS: 'receiptCredits',
}

const CASH_POST_AUTH_CODES: Record<string, string> = {
  FINANCE_CASH_CLOSED_PERIOD: 'closedPeriod',
  FINANCE_CASH_ACCOUNT_ARCHIVED: 'accountArchived',
  FINANCE_CASH_ACCOUNT_HAS_SCHEDULES: 'accountHasSchedules',
  FINANCE_CASH_MATCHED_ENTRY: 'matchedEntry',
  FINANCE_CASH_REVERSED_ENTRY: 'reversedEntry',
  FINANCE_CASH_NOT_FOUND: 'recordMissing',
}

export const cashErrorKey = (e: unknown) => {
  if (e instanceof ApiClientError) {
    const known = e.code ? CASH_ERROR_CODES[e.code] : undefined
    if (known) return known
    if (e.status === 401 || e.status === 403) return 'denied'
    const scoped = e.code ? CASH_POST_AUTH_CODES[e.code] : undefined
    if (scoped) return scoped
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
