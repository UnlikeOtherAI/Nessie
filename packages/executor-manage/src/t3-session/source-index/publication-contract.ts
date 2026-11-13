import { createHash } from 'node:crypto'
import { canonicalExecutorJson } from '../../executor-canonical-json.js'
import { decimal, object, requireT3, text } from '../broker/validation.js'

export const T3_CATALOG_PAGE_LIMIT = 500

function count(value: unknown, maximum = 1_000_000): number {
  requireT3(typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= maximum,
    'T3_CATALOG_INVALID_COUNT')
  return value
}

export function parseT3Publication(value: unknown) {
  const row = object(value, ['environmentId', 'physicalRootKey', 'captureGeneration', 'selectionKey',
    'sourceHighWater', 'snapshotDigest', 'totalPages', 'totalEntries', 'scope'])
  const totalPages = count(row.totalPages)
  const totalEntries = count(row.totalEntries)
  requireT3((totalPages === 0) === (totalEntries === 0) && totalPages <= totalEntries
    && totalEntries <= totalPages * T3_CATALOG_PAGE_LIMIT, 'T3_CATALOG_INVALID_COUNT')
  requireT3(row.scope === 'source' || row.scope === 'selection', 'T3_CATALOG_INVALID_SCOPE')
  const sourceHighWater = decimal(row.sourceHighWater)
  requireT3(BigInt(sourceHighWater) <= BigInt(Number.MAX_SAFE_INTEGER), 'T3_INVALID_SOURCE_SEQUENCE')
  return { environmentId: text(row.environmentId), physicalRootKey: text(row.physicalRootKey),
    captureGeneration: text(row.captureGeneration), selectionKey: text(row.selectionKey),
    sourceHighWater, snapshotDigest: text(row.snapshotDigest), totalPages, totalEntries, scope: row.scope }
}

export type T3CatalogPublicationInput = ReturnType<typeof parseT3Publication>

export function parseT3CatalogPage(value: unknown) {
  const page = object(value, ['pageOrdinal', 'firstEntry', 'entries'])
  requireT3(Array.isArray(page.entries) && page.entries.length > 0 && page.entries.length <= T3_CATALOG_PAGE_LIMIT,
    'T3_CATALOG_INVALID_PAGE')
  const entries = page.entries.map(value => {
    const row = object(value, ['threadId', 'groupPath', 'groupOrdinal', 'rowOrdinal', 'sourceState'])
    requireT3(Array.isArray(row.groupPath) && row.groupPath.length > 0 && row.groupPath.length <= 16,
      'T3_CATALOG_INVALID_GROUP')
    requireT3(row.sourceState === 'active' || row.sourceState === 'archived' || row.sourceState === 'deleted',
      'T3_CATALOG_INVALID_STATE')
    return { threadId: text(row.threadId), groupPath: row.groupPath.map(key => text(key)),
      groupOrdinal: count(row.groupOrdinal), rowOrdinal: count(row.rowOrdinal), sourceState: row.sourceState }
  })
  return { pageOrdinal: count(page.pageOrdinal), firstEntry: count(page.firstEntry), entries }
}

export type T3CatalogPageInput = ReturnType<typeof parseT3CatalogPage>

export function t3CatalogDigest(value: unknown): string {
  return `sha256:${createHash('sha256').update(canonicalExecutorJson(value)).digest('hex')}`
}

export function requireT3CatalogOrder(entries: T3CatalogPageInput['entries'], previous?: {
  groupOrdinal: number; rowOrdinal: number; groupPath: string[];
} | null) {
  let last = previous
  for (const entry of entries) {
    if (!last) requireT3(entry.groupOrdinal === 0 && entry.rowOrdinal === 0, 'T3_CATALOG_ORDER_GAP')
    else if (entry.groupOrdinal === last.groupOrdinal) requireT3(entry.rowOrdinal === last.rowOrdinal + 1
      && canonicalExecutorJson(entry.groupPath) === canonicalExecutorJson(last.groupPath), 'T3_CATALOG_ORDER_GAP')
    else requireT3(entry.groupOrdinal === last.groupOrdinal + 1 && entry.rowOrdinal === 0,
      'T3_CATALOG_ORDER_GAP')
    last = entry
  }
}
