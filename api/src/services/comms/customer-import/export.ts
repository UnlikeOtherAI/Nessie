import type { AuthorizedActionContext } from '@nessie/schemas'
import { importNow, type CustomerImportDeps } from './deps.js'
import { loadCustomerImport } from './store.js'
import { openImportStaging } from './staging.js'
import { publicImportReceipt } from './receipts.js'

/** Quote every field and neutralize formula-leading cells after whitespace/control characters. */
export const importCsvCell = (value: unknown): string => {
  let text = String(value ?? '')
  if (/^[\s\u0000-\u001f]*[=+\-@]/.test(text)) text = `'${text}`
  return `"${text.replace(/"/g, '""')}"`
}
export const exportCustomerImportIssues = async (
  deps: CustomerImportDeps, actor: AuthorizedActionContext, id: string,
) => {
  const { batch } = await loadCustomerImport(deps, actor, id)
  const receipts = await deps.prisma.commsCustomerImportRow.findMany({ where: { batchId: id }, orderBy: { ordinal: 'asc' } })
  const rows = receipts.map((row) => publicImportReceipt(row, batch, importNow(deps)))
  if (!rows.length && batch.stagingCiphertext && batch.expiresAt > importNow(deps)) {
    rows.push(...(openImportStaging(deps.encryption, batch).validation ?? []))
  }
  return ['source_row,outcome,code,property,reason', ...rows.filter((row) => !['imported', 'pending'].includes(row.outcome))
    .map((row) => [row.ordinal, row.outcome, row.code, row.propertyKey, row.reason].map(importCsvCell).join(','))].join('\r\n') + '\r\n'
}
