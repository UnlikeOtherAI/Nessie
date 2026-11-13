import type { Prisma, ExecutorT3CatalogPublication, ExecutorT3CatalogEntry } from '@prisma/client'
import { requireT3 } from '../broker/validation.js'
import { lockT3Source } from './currentness.js'
import { requireT3CatalogOrder, t3CatalogDigest,
  type T3CatalogPageInput, type T3CatalogPublicationInput } from './publication-contract.js'

/** Internal transaction input. The public entry consumes the canonical purpose
 * grant first; passing this record alone is not a publication permission.
 */
export type T3CatalogPublicationRecord = T3CatalogPublicationInput & {
  executorId: string; publicationGrantRef: string; provenance: 'prospective_unattested' | 'proven_continuity';
}

async function publication(tx: Prisma.TransactionClient, input: T3CatalogPublicationRecord) {
  const root = await lockT3Source(tx, input)
  requireT3(root.captureGeneration === input.captureGeneration && root.availability === 'available',
    'T3_CAPTURE_GENERATION_CONFLICT')
  const identity = { executorId: input.executorId, environmentId: input.environmentId,
    physicalRootKey: input.physicalRootKey, captureGeneration: input.captureGeneration,
    selectionKey: input.selectionKey }
  const row = await tx.executorT3CatalogPublication.upsert({
    where: { executorId_environmentId_physicalRootKey_captureGeneration_selectionKey: identity },
    create: { ...input, sourceHighWater: BigInt(input.sourceHighWater) }, update: {},
  })
  requireT3(row.sourceHighWater === BigInt(input.sourceHighWater) && row.snapshotDigest === input.snapshotDigest
    && row.publicationGrantRef === input.publicationGrantRef && row.provenance === input.provenance
    && row.totalEntries === input.totalEntries && row.totalPages === input.totalPages && row.scope === input.scope,
  'T3_CATALOG_PUBLICATION_CONFLICT')
  requireT3(row.state !== 'invalidated', 'T3_CATALOG_INVALIDATED')
  return row
}

const receipt = (row: ExecutorT3CatalogPublication) => ({ publicationId: row.id, state: row.state,
  captureGeneration: row.captureGeneration, selectionKey: row.selectionKey,
  nextPage: row.nextPage, nextEntry: row.nextEntry, totalPages: row.totalPages, totalEntries: row.totalEntries })

async function requireCapturedEntries(tx: Prisma.TransactionClient, row: ExecutorT3CatalogPublication,
  entries: readonly Pick<ExecutorT3CatalogEntry, 'threadId' | 'sourceState'>[],
  phase: 'page' | 'completion') {
  const sources = await tx.executorT3SessionSource.findMany({ where: { executorId: row.executorId,
    environmentId: row.environmentId, physicalRootKey: row.physicalRootKey,
    threadId: { in: [...new Set(entries.map(entry => entry.threadId))] },
  }, select: { threadId: true, captureGeneration: true, sourceHighWater: true, captureDigest: true,
    sourceState: true, importState: true, legacyHydratedGeneration: true } })
  const byId = new Map(sources.map(source => [source.threadId, source]))
  for (const entry of entries) {
    const source = byId.get(entry.threadId)
    requireT3(source && source.captureGeneration === row.captureGeneration
      && source.sourceHighWater === row.sourceHighWater && source.captureDigest === row.snapshotDigest,
    'T3_CATALOG_SOURCE_NOT_CAPTURED')
    requireT3(source.sourceState === entry.sourceState,
      phase === 'page' ? 'T3_CATALOG_SOURCE_STATE_CONFLICT' : 'T3_CATALOG_SOURCE_NOT_CAPTURED')
    if (entry.sourceState !== 'deleted') requireT3(source.importState === 'history_ready'
      && source.legacyHydratedGeneration === row.captureGeneration,
    phase === 'page' ? 'T3_CATALOG_SOURCE_NOT_HYDRATED' : 'T3_CATALOG_SOURCE_NOT_CAPTURED')
  }
}

export async function writeT3CatalogPageInTransaction(tx: Prisma.TransactionClient,
  input: T3CatalogPublicationRecord, page: T3CatalogPageInput, digest = t3CatalogDigest(page)) {
  const row = await publication(tx, input)
  const old = await tx.executorT3CatalogPage.findUnique({ where: {
    publicationId_pageOrdinal: { publicationId: row.id, pageOrdinal: page.pageOrdinal },
  } })
  if (old) {
    requireT3(old.digest === digest && old.firstEntry === page.firstEntry && old.entryCount === page.entries.length,
      'T3_CATALOG_PAGE_CONFLICT')
    return receipt(row)
  }
  requireT3(row.state === 'staging' && page.pageOrdinal === row.nextPage && page.firstEntry === row.nextEntry
    && page.pageOrdinal < row.totalPages && page.firstEntry + page.entries.length <= row.totalEntries,
  'T3_CATALOG_PAGE_GAP')
  const last = row.nextEntry === 0 ? null : await tx.executorT3CatalogEntry.findUnique({ where: {
    publicationId_ordinal: { publicationId: row.id, ordinal: row.nextEntry - 1 },
  } })
  requireT3(row.nextEntry === 0 || last, 'T3_CATALOG_PAGE_GAP')
  requireT3CatalogOrder(page.entries, last)
  await requireCapturedEntries(tx, row, page.entries, 'page')
  await tx.executorT3CatalogPage.create({ data: { publicationId: row.id, pageOrdinal: page.pageOrdinal,
    digest, firstEntry: page.firstEntry, entryCount: page.entries.length } })
  await tx.executorT3CatalogEntry.createMany({ data: page.entries.map((entry, index) => ({ ...entry,
    executorId: input.executorId, environmentId: input.environmentId, publicationId: row.id,
    pageOrdinal: page.pageOrdinal, ordinal: page.firstEntry + index,
  })) })
  return receipt(await tx.executorT3CatalogPublication.update({ where: { id: row.id }, data: {
    nextPage: row.nextPage + 1, nextEntry: row.nextEntry + page.entries.length,
  } }))
}

export async function completeT3CatalogPublicationInTransaction(tx: Prisma.TransactionClient,
  input: T3CatalogPublicationRecord, now = new Date()) {
  const row = await publication(tx, input)
  requireT3(row.nextPage === row.totalPages && row.nextEntry === row.totalEntries, 'T3_CATALOG_INCOMPLETE')
  const [pages, entries] = await Promise.all([
    tx.executorT3CatalogPage.count({ where: { publicationId: row.id } }),
    tx.executorT3CatalogEntry.count({ where: { publicationId: row.id } }),
  ])
  requireT3(pages === row.totalPages && entries === row.totalEntries, 'T3_CATALOG_INCOMPLETE')
  // Even completed replay rechecks current capture evidence. A stale receipt
  // cannot resurrect visibility after replacement, lost hydration or revocation.
  // Explicit batches avoid a stale-statistics nested-loop plan that scanned all
  // source rows once per catalog entry. The source lock stays held throughout;
  // neither validation nor completion releases or renews publication authority.
  for (let first = 0; first < row.totalEntries; first += 500) {
    const batch = await tx.executorT3CatalogEntry.findMany({ where: {
      publicationId: row.id, ordinal: { gte: first, lt: first + 500 },
    }, orderBy: { ordinal: 'asc' }, select: { ordinal: true, threadId: true, sourceState: true } })
    requireT3(batch.length === Math.min(500, row.totalEntries - first)
      && batch.every((entry, index) => entry.ordinal === first + index), 'T3_CATALOG_INCOMPLETE')
    await requireCapturedEntries(tx, row, batch, 'completion')
  }
  if (row.scope === 'source') {
    // Every distinct published member was checked above against this exact
    // source. Equal live cardinality therefore proves no live member is unseen.
    const [sourceCount, publishedCount] = await Promise.all([
      tx.executorT3SessionSource.count({ where: { executorId: row.executorId, environmentId: row.environmentId,
        physicalRootKey: row.physicalRootKey, sourceState: { not: 'deleted' } } }),
      tx.executorT3CatalogEntry.count({ where: { publicationId: row.id, sourceState: { not: 'deleted' } } }),
    ])
    requireT3(sourceCount === publishedCount, 'T3_CATALOG_UNSEEN_SOURCES')
    await tx.executorT3SourceRoot.update({ where: { executorId_physicalRootKey: {
      executorId: row.executorId, physicalRootKey: row.physicalRootKey,
    } }, data: { legacyHydratedGeneration: row.captureGeneration, catalogCompleteGeneration: row.captureGeneration } })
  }
  if (row.state === 'complete') return receipt(row)
  return receipt(await tx.executorT3CatalogPublication.update({ where: { id: row.id },
    data: { state: 'complete', completedAt: now } }))
}
