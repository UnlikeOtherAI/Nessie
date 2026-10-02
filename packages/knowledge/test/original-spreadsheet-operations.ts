import * as operations from '../src/spreadsheet/index.js'
import type { SpreadsheetServiceDeps } from '../src/spreadsheet/index.js'
import type { OriginalKnowledgeFixture } from './original-knowledge-fixture.js'

export * from '../src/spreadsheet/index.js'

const sessions = new WeakMap<SpreadsheetServiceDeps, OriginalKnowledgeFixture['run']>()

/** Register the original person explicitly, never derive authority from selectors. */
export const registerOriginalSpreadsheetService = (
  service: SpreadsheetServiceDeps, run: OriginalKnowledgeFixture['run'],
) => { sessions.set(service, run) }

const originalEntry = <Args extends unknown[], Result>(
  operation: (service: SpreadsheetServiceDeps, ...args: Args) => Promise<Result>,
) => (service: SpreadsheetServiceDeps, ...args: Args): Promise<Result> => {
  const run = sessions.get(service)
  if (!run) throw new Error('This spreadsheet service requires its original issued fixture session.')
  return run(() => operation(service, ...args))
}

export const applySpreadsheetBatch = originalEntry(operations.applySpreadsheetBatch)
export const bootstrapSpreadsheet = originalEntry(operations.bootstrapSpreadsheet)
export const createSpreadsheetPage = originalEntry(operations.createSpreadsheetPage)
export const createSpreadsheetSnapshot = originalEntry(operations.createSpreadsheetSnapshot)
export const completeSpreadsheetImport = originalEntry(operations.completeSpreadsheetImport)
export const listSpreadsheetBatches = originalEntry(operations.listSpreadsheetBatches)
export const readSpreadsheetRange = originalEntry(operations.readSpreadsheetRange)
export const restoreSpreadsheetVersion = originalEntry(operations.restoreSpreadsheetVersion)
export const restructureSpreadsheet = originalEntry(operations.restructureSpreadsheet)
export const migrateSpreadsheetEngine = originalEntry(operations.migrateSpreadsheetEngine)
export const getSpreadsheetFilters = originalEntry(operations.getSpreadsheetFilters)
export const setSpreadsheetFilter = originalEntry(operations.setSpreadsheetFilter)
export const clearSpreadsheetFilter = originalEntry(operations.clearSpreadsheetFilter)
export const reapplySpreadsheetFilter = originalEntry(operations.reapplySpreadsheetFilter)
