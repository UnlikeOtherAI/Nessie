import type { Prisma } from '@prisma/client'
import { requireT3 } from '../broker/validation.js'
import { lockT3Source, type T3SourceIdentity } from './currentness.js'

/** Metadata repository for the canonical entitled catalog reader. The caller
 * consumes read-purpose authority before and after it, separately from publish.
 * Never use these identities as permission to read the local engine transcript.
 */
export async function readT3CatalogPageInTransaction(tx: Prisma.TransactionClient,
  input: T3SourceIdentity & { selectionKey: string; publicationId?: string; afterOrdinal?: number; limit: number }) {
  requireT3(Number.isSafeInteger(input.limit) && input.limit > 0 && input.limit <= 500, 'T3_CATALOG_INVALID_COUNT')
  const after = input.afterOrdinal ?? -1
  requireT3(Number.isSafeInteger(after) && after >= -1, 'T3_CATALOG_INVALID_CURSOR')
  const root = await lockT3Source(tx, input, { allowConflict: true })
  const publication = await tx.executorT3CatalogPublication.findFirst({ where: {
    executorId: input.executorId, environmentId: input.environmentId, physicalRootKey: input.physicalRootKey,
    selectionKey: input.selectionKey, completedAt: { not: null },
    ...(input.publicationId ? { id: input.publicationId } : {}),
  }, orderBy: [{ completedAt: 'desc' }, { createdAt: 'desc' }] })
  requireT3(publication, 'T3_CATALOG_NOT_PUBLISHED')
  requireT3(after < publication.totalEntries || publication.totalEntries === 0 && after === -1,
    'T3_CATALOG_INVALID_CURSOR')
  const entries = await tx.executorT3CatalogEntry.findMany({ where: {
    publicationId: publication.id, ordinal: { gt: after },
  }, orderBy: { ordinal: 'asc' }, take: input.limit,
  include: { source: { select: { sessionId: true, sourceState: true } } } })
  // Detect deletion/corruption instead of reporting a gap as a complete page.
  requireT3(entries.every((entry, index) => entry.ordinal === after + index + 1)
    && entries.length === Math.min(input.limit, publication.totalEntries - after - 1), 'T3_CATALOG_INCOMPLETE')
  const last = entries.at(-1)?.ordinal ?? after
  return { publicationId: publication.id, selectionKey: publication.selectionKey,
    captureGeneration: publication.captureGeneration, sourceHighWater: publication.sourceHighWater.toString(),
    provenance: publication.provenance, state: root.sourceConflict ? 'conflict' as const : root.availability === 'available'
      && root.captureGeneration === publication.captureGeneration && publication.state === 'complete'
      ? 'current' as const : 'stale' as const,
    entries: entries.map(entry => ({ threadId: entry.threadId, sessionId: entry.source.sessionId,
      ordinal: entry.ordinal, groupPath: entry.groupPath,
      groupOrdinal: entry.groupOrdinal, rowOrdinal: entry.rowOrdinal,
      sourceState: entry.source.sourceState === 'deleted' ? 'deleted' : entry.sourceState })),
    next: last + 1 < publication.totalEntries ? { publicationId: publication.id, afterOrdinal: last } : null }
}
