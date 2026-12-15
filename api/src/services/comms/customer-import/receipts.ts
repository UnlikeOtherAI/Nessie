import type { CommsCustomerImportBatch, CommsCustomerImportRow as Receipt } from '@prisma/client'
import { CommsCustomerKeySchema, type CommsCustomerImportCounts, type CommsCustomerImportRow } from '@nessie/schemas'

export const importIssueReasons: Record<string, string> = {
  IDENTITY_LIMIT: 'Use at most 10 email and phone identity values per row.',
  REQUIRED_VALUE: 'The required property is empty.', INVALID_NAME: 'Provide a nonempty name of at most 250 characters.',
  INVALID_EMAIL: 'Provide a valid email address.', INVALID_PHONE: 'Provide an international phone number with its country code.',
  INVALID_NUMBER: 'The number is invalid or outside this property’s limits.', INVALID_DATE: 'Provide a real date in YYYY-MM-DD form.',
  INVALID_DATETIME: 'Provide an ISO timestamp with Z or an explicit offset.', INVALID_BOOLEAN: 'Use true, false, 1 or 0 for a boolean property.',
  INVALID_OPTION: 'Choose a current option value or its exact unique label.', TEXT_TOO_LONG: 'The value exceeds this property’s length limit.',
  INVALID_MULTI_VALUE: 'Use at most 100 values separated by semicolons.', UNSUPPORTED_TYPE: 'This property type is unsupported.',
  UNCACHED_FORMULA: 'The formula has no verifiable saved cached value; export plain values, save as XLSX, or ignore this column.',
  CELL_ERROR: 'The source cell contains a spreadsheet error.',
  FILE_DUPLICATE: 'An earlier row has the same identity.', EXISTING_IDENTITY: 'A client with the same identity already exists; nothing was overwritten.',
  IDENTITY_LOOKUP_FAILED: 'The CRM could not confirm whether this identity already exists.',
  CRM_DUPLICATE: 'The CRM refused a duplicate client; nothing was overwritten.', CRM_CREATE_REFUSED: 'The CRM refused this row under its current policy.',
  CRM_INPUT_REQUIRED: 'The CRM requires human input or approval for this row.',
  WRITE_UNCERTAIN: 'The CRM write may have succeeded. Reconcile it before trying again.',
  RECEIPT_UNCERTAIN: 'The CRM write may have succeeded, but its receipt could not be saved. Reconcile it before trying again.',
}
export const countsForImportRows = (rows: CommsCustomerImportRow[], total = rows.length): CommsCustomerImportCounts => {
  const counts: CommsCustomerImportCounts = {
    total, imported: 0, skipped: 0, invalid: 0, failed: 0, uncertain: 0, pending: total,
  }
  for (const row of rows) {
    if (row.outcome === 'pending') continue
    counts[row.outcome]++; counts.pending--
  }
  return counts
}

export const publicImportReceipt = (
  row: Receipt, batch: CommsCustomerImportBatch, now: Date,
): CommsCustomerImportRow => {
  const stale = row.outcome === 'started' && (batch.leaseUntil === null || batch.leaseUntil <= now)
  const outcome = row.outcome === 'started' ? stale ? 'uncertain' : 'pending' : row.outcome === 'checking' ? 'pending' : row.outcome
  const code = stale ? 'WRITE_UNCERTAIN' : row.code
  const key = CommsCustomerKeySchema.safeParse(row.recordKey)
  return { ordinal: row.ordinal, outcome: outcome as CommsCustomerImportRow['outcome'], code,
    reason: code ? importIssueReasons[code] ?? 'The CRM could not import this row.' : null,
    propertyKey: row.propertyKey, recordKey: key.success ? key.data : null,
    retryEligible: outcome === 'uncertain' && batch.provider === 'deepcrm' && batch.stagingCiphertext !== null
      && batch.expiresAt > now && row.startedAt !== null && now.getTime() - row.startedAt.getTime() < 24 * 3600000,
  }
}
