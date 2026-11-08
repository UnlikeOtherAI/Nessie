import { Prisma, type ExecutorT3CatalogPublication } from '@prisma/client'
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
    physicalRootKey: input.physicalRootKey, captureGeneration: input.captureGeneration, selectionKey: input.selectionKey }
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
  const ids = [...new Set(page.entries.map(entry => entry.threadId))]
  const sources = await tx.executorT3SessionSource.findMany({ where: { executorId: input.executorId,
    environmentId: input.environmentId, physicalRootKey: input.physicalRootKey, threadId: { in: ids },
  } })
  const byId = new Map(sources.map(source => [source.threadId, source]))
  for (const entry of page.entries) {
    const source = byId.get(entry.threadId)
    requireT3(source && source.captureGeneration === input.captureGeneration
      && source.sourceHighWater === row.sourceHighWater && source.captureDigest === row.snapshotDigest,
    'T3_CATALOG_SOURCE_NOT_CAPTURED')
    requireT3(source.sourceState === entry.sourceState, 'T3_CATALOG_SOURCE_STATE_CONFLICT')
    if (entry.sourceState !== 'deleted') requireT3(source.importState === 'history_ready'
      && source.legacyHydratedGeneration === input.captureGeneration, 'T3_CATALOG_SOURCE_NOT_HYDRATED')
  }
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
  const invalid = await tx.$queryRaw<{ found: number }[]>(Prisma.sql`
    SELECT 1 AS found FROM executor_t3_catalog_entries c JOIN executor_t3_session_sources s
      ON (s.executor_id, s.environment_id, s.thread_id) = (c.executor_id, c.environment_id, c.thread_id)
    WHERE c.publication_id = ${row.id}::uuid AND (s.physical_root_key IS DISTINCT FROM ${row.physicalRootKey}
      OR s.capture_generation IS DISTINCT FROM ${row.captureGeneration}
      OR s.source_high_water IS DISTINCT FROM ${row.sourceHighWater}
      OR s.capture_digest IS DISTINCT FROM ${row.snapshotDigest} OR s.source_state <> c.source_state
      OR (s.source_state <> 'deleted' AND (s.legacy_hydrated_generation IS DISTINCT FROM ${row.captureGeneration}
        OR s.import_state <> 'history_ready'))) LIMIT 1`)
  requireT3(invalid.length === 0, 'T3_CATALOG_SOURCE_NOT_CAPTURED')
  if (row.scope === 'source') {
    const unseen = await tx.$queryRaw<{ found: number }[]>(Prisma.sql`
      SELECT 1 AS found FROM executor_t3_session_sources s WHERE s.executor_id = ${row.executorId}::uuid
      AND s.environment_id = ${row.environmentId} AND s.physical_root_key = ${row.physicalRootKey}
      AND s.source_state <> 'deleted' AND NOT EXISTS (SELECT 1 FROM executor_t3_catalog_entries c
        WHERE c.publication_id = ${row.id}::uuid AND c.thread_id = s.thread_id) LIMIT 1`)
    requireT3(unseen.length === 0, 'T3_CATALOG_UNSEEN_SOURCES')
    await tx.executorT3SourceRoot.update({ where: { executorId_physicalRootKey: {
      executorId: row.executorId, physicalRootKey: row.physicalRootKey,
    } }, data: { legacyHydratedGeneration: row.captureGeneration, catalogCompleteGeneration: row.captureGeneration } })
  }
  if (row.state === 'complete') return receipt(row)
  return receipt(await tx.executorT3CatalogPublication.update({ where: { id: row.id },
    data: { state: 'complete', completedAt: now } }))
}
