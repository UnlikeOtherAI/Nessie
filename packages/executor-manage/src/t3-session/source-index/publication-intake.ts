import { Prisma, type PrismaClient } from '@prisma/client'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import { T3CatalogPublicationExchangeSchema } from '@nessie/schemas/t3-session'
import { authorizeExecutorDaemonControlCall } from '../../executor-daemon.js'
import { consumeT3CatalogPublication, consumeT3CatalogCaptureTransition,
  admitRetainedT3SessionMapping } from '../ownership/import-publication.js'
import { prepareRetainedImportGrantActor } from '../ownership/import-grants.js'
import { requireT3 } from '../broker/validation.js'
import { parseT3Publication, parseT3CatalogPage, t3CatalogDigest } from './publication-contract.js'
import { writeT3CatalogPageInTransaction, completeT3CatalogPublicationInTransaction } from './publication-store.js'
import { lockT3Source, advanceT3Capture } from './currentness.js'

/** Machine-only publication. Machine proof is checked before refreshing the
 * actual source-owner grant's saved human. A read credential cannot enter here.
 */
export async function recordT3CatalogPublication(
  deps: { prisma: PrismaClient; humanAuthority: HumanAuthorityAdmission },
  value: unknown) {
  const input = T3CatalogPublicationExchangeSchema.parse(value)
  const publication = parseT3Publication(input.publication)
  const { signature, ...payload } = input
  const control = { ...input, signature, payload, type: 't3_catalog' as const }
  await authorizeExecutorDaemonControlCall(deps.prisma, control, async () => undefined)
  const actor = await prepareRetainedImportGrantActor(deps.prisma, deps.humanAuthority,
    { executorId: input.executorId, grantId: input.grantId })
  return authorizeExecutorDaemonControlCall(deps.prisma, control, async tx => {
    const target = { grantId: input.grantId, executorId: input.executorId,
      environmentId: publication.environmentId, physicalRootKey: publication.physicalRootKey,
      captureGeneration: publication.captureGeneration, selectionKey: publication.selectionKey,
      purpose: 'catalog-publish' as const }
    const threadIds = input.operation === 't3.catalog.page' ? input.page.entries.map(entry => entry.threadId) : []
    // The daemon transaction already holds the executor connection lock. Take
    // the grant before the source locks, including retries of page zero.
    const locked = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT id FROM executor_t3_import_grants WHERE id = ${target.grantId}::uuid FOR UPDATE`)
    requireT3(locked.length === 1, 'T3_CATALOG_SCOPE_DENIED')
    const root = await lockT3Source(tx, target)
    if (root.captureGeneration !== target.captureGeneration) {
      const first = input.operation === 't3.catalog.page'
        ? input.page.pageOrdinal === 0 && input.page.firstEntry === 0
        : publication.totalPages === 0 && publication.totalEntries === 0
      requireT3(first && publication.scope === 'source', 'T3_CAPTURE_GENERATION_CONFLICT')
      await consumeT3CatalogCaptureTransition(tx, { ...target, threadIds }, actor)
      // Only the real whole-source publish consumer permits this CAS. The root
      // trigger permanently revokes mismatched pending/active grants and leases;
      // failed page/mapping validation rolls the entire transition back.
      await advanceT3Capture(tx, { ...target, previousGeneration: root.captureGeneration })
    }
    const grant = await consumeT3CatalogPublication(tx, { ...target, threadIds }, actor)
    requireT3(publication.scope !== 'source' || grant.selectionScope === 'whole_source', 'T3_CATALOG_SCOPE_DENIED')
    const record = { ...publication, executorId: input.executorId,
      publicationGrantRef: JSON.stringify([grant.grantId, grant.generation]), provenance: 'prospective_unattested' as const }
    if (input.operation === 't3.catalog.page') {
      for (const entry of input.page.entries) {
        const identity = { executorId: input.executorId, environmentId: publication.environmentId,
          threadId: entry.threadId }
        const previous = await tx.executorT3SessionSource.findUnique({ where: {
          executorId_environmentId_threadId: identity,
        } })
        requireT3(previous?.sourceState !== 'deleted' || entry.sourceState === 'deleted', 'T3_TOMBSTONE_IMMUTABLE')
        const mapping = await admitRetainedT3SessionMapping(tx, { ...target, ...entry.mapping,
          threadId: entry.threadId, sourceState: entry.sourceState }, actor)
        // Capture publication follows the real held producer's hydrated snapshot.
        // This metadata stores no transcript and grants no native writer takeover.
        await tx.executorT3SessionSource.update({ where: { executorId_environmentId_threadId: identity }, data: {
          captureGeneration: publication.captureGeneration, captureDigest: publication.snapshotDigest,
          sourceHighWater: BigInt(publication.sourceHighWater), legacyHydratedGeneration: publication.captureGeneration,
          importState: 'history_ready', sourceState: entry.sourceState, projectRef: entry.mapping.projectRef,
        } })
        await tx.executorHostSession.update({ where: { executorId_sessionId: {
          executorId: input.executorId, sessionId: mapping.sessionId,
        } }, data: { title: entry.mapping.title } })
      }
      const page = parseT3CatalogPage({ pageOrdinal: input.page.pageOrdinal, firstEntry: input.page.firstEntry,
        entries: input.page.entries.map(({ mapping: _mapping, ...entry }) => entry) })
      const receipt = await writeT3CatalogPageInTransaction(tx, record, page, t3CatalogDigest(input.page))
      await consumeT3CatalogPublication(tx, { ...target, threadIds }, actor)
      return receipt
    }
    if (grant.selectionScope === 'threads') {
      requireT3(Array.isArray(grant.selectedThreadIds) && typeof grant.expectedThreadCount === 'number',
        'T3_CATALOG_SCOPE_DENIED')
      const stored = await tx.executorT3CatalogPublication.findUnique({ where: {
        executorId_environmentId_physicalRootKey_captureGeneration_selectionKey: {
          executorId: input.executorId, environmentId: publication.environmentId,
          physicalRootKey: publication.physicalRootKey, captureGeneration: publication.captureGeneration,
          selectionKey: publication.selectionKey,
        },
      } })
      requireT3(stored, 'T3_CATALOG_INCOMPLETE')
      const rows = await tx.executorT3CatalogEntry.findMany({ where: { publicationId: stored.id },
        select: { threadId: true }, take: 65 })
      const ids = new Set(rows.map(row => row.threadId))
      requireT3(rows.length === grant.expectedThreadCount && ids.size === grant.expectedThreadCount
        && grant.selectedThreadIds.every(id => ids.has(id)), 'T3_CATALOG_SELECTION_INCOMPLETE')
    }
    const receipt = await completeT3CatalogPublicationInTransaction(tx, record)
    await consumeT3CatalogPublication(tx, { ...target, threadIds: [] }, actor)
    return receipt
  })
}
