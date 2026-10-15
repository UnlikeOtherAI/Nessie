import type { CommsCustomerImportBatch } from '@nessie/schemas'

export type ImportStep = 'source' | 'sheet' | 'mapping' | 'review' | 'validation' | 'progress' | 'results'

export const importHasStarted = (batch: CommsCustomerImportBatch): boolean =>
  batch.state === 'importing' || batch.rows.length > 0 || batch.counts.pending < batch.counts.total

/**
 * Where Add contacts stands with one import: choosing what to read, reading
 * it, fixing its columns, checking the people, adding them, done. It is read
 * off the batch alone, so a reload lands where the person left.
 */
export type AddPhase = 'choose' | 'reading' | 'columns' | 'review' | 'adding' | 'done'

export const addContactsPhase = (batch: CommsCustomerImportBatch | null): AddPhase => {
  if (!batch) return 'choose'
  if (batch.state === 'reading' || batch.state === 'source') return 'reading'
  if (batch.state === 'completed' || batch.state === 'cancelled' || batch.state === 'expired') return 'done'
  if (importHasStarted(batch)) return batch.counts.pending === 0 ? 'done' : 'adding'
  // Confirmed and not yet begun: the next thing is the first write.
  if (batch.state === 'ready') return 'adding'
  // A mapping nobody has completed is the person's to finish; with one saved, the people can be checked.
  return batch.mappingHash ? 'review' : 'columns'
}

export const recoveredImportStep = (batch: CommsCustomerImportBatch): ImportStep => {
  if (batch.state === 'reading') return 'source'
  if (batch.state === 'source') return 'sheet'
  if (batch.state === 'mapping') return 'mapping'
  if (batch.counts.pending === 0 && batch.counts.total > 0) return 'results'
  if (batch.state === 'importing') return 'progress'
  if (batch.state === 'completed' || batch.state === 'cancelled' || batch.state === 'expired') return 'results'
  return importHasStarted(batch) ? 'progress' : 'review'
}
