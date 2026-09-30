import type { CommsCustomerImportBatch } from '@nessie/schemas'

export type ImportStep = 'source' | 'sheet' | 'mapping' | 'review' | 'validation' | 'progress' | 'results'

export const importHasStarted = (batch: CommsCustomerImportBatch): boolean =>
  batch.state === 'importing' || batch.rows.length > 0 || batch.counts.pending < batch.counts.total

export const recoveredImportStep = (batch: CommsCustomerImportBatch): ImportStep => {
  if (batch.state === 'source') return 'sheet'
  if (batch.state === 'mapping') return 'mapping'
  if (batch.counts.pending === 0 && batch.counts.total > 0) return 'results'
  if (batch.state === 'importing') return 'progress'
  if (batch.state === 'completed' || batch.state === 'cancelled' || batch.state === 'expired') return 'results'
  return importHasStarted(batch) ? 'progress' : 'review'
}
