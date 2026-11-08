import { Prisma } from '@prisma/client'
import { requireT3 } from '../broker/validation.js'

export type T3SourceIdentity = { executorId: string; environmentId: string; physicalRootKey: string }

/** Take these locks for every source attachment, hydration, publication and
 * capture advance, including first insert. Trigger invalidation alone races it.
 */
export async function lockT3Source(tx: Prisma.TransactionClient, input: T3SourceIdentity,
  options: { allowConflict?: boolean } = {}) {
  await tx.$queryRaw(Prisma.sql`SELECT environment_id FROM executor_t3_environments
    WHERE executor_id = ${input.executorId}::uuid AND environment_id = ${input.environmentId} FOR UPDATE`)
  await tx.$queryRaw(Prisma.sql`SELECT physical_root_key FROM executor_t3_source_roots
    WHERE executor_id = ${input.executorId}::uuid AND environment_id = ${input.environmentId}
      AND physical_root_key = ${input.physicalRootKey} FOR UPDATE`)
  const environment = await tx.executorT3Environment.findUnique({ where: {
    executorId_environmentId: { executorId: input.executorId, environmentId: input.environmentId },
  } })
  const root = await tx.executorT3SourceRoot.findUnique({ where: {
    executorId_physicalRootKey: { executorId: input.executorId, physicalRootKey: input.physicalRootKey },
  } })
  requireT3(environment && root && root.environmentId === input.environmentId, 'T3_SOURCE_NOT_ADMITTED')
  requireT3(options.allowConflict || !environment.sourceConflict, 'T3_SOURCE_CONFLICT')
  return { ...root, sourceConflict: environment.sourceConflict }
}

/** Internal metadata predicate, never a user-facing catalogue or a read grant.
 * An empty source is distinct from an incomplete or unavailable source.
 */
export async function inspectT3SourceCurrentness(tx: Prisma.TransactionClient, input: T3SourceIdentity) {
  const root = await lockT3Source(tx, input)
  const generation = root.captureGeneration
  const incomplete = await tx.executorT3SessionSource.count({ where: { executorId: input.executorId,
    environmentId: input.environmentId, physicalRootKey: input.physicalRootKey, sourceState: { not: 'deleted' },
    OR: [{ captureGeneration: null }, { captureGeneration: { not: generation ?? '' } },
      { legacyHydratedGeneration: null }, { legacyHydratedGeneration: { not: generation ?? '' } },
      { importState: { not: 'history_ready' } }, { captureDigest: null }, { sourceHighWater: null }],
  } })
  const ordered = generation !== null && await tx.executorT3CatalogPublication.count({ where: {
    executorId: input.executorId, environmentId: input.environmentId, physicalRootKey: input.physicalRootKey,
    captureGeneration: generation, scope: 'source', state: 'complete',
  } }) > 0
  return { generation, available: root.availability === 'available',
    metadataComplete: root.availability === 'available' && generation !== null
      && root.catalogCompleteGeneration === generation && root.legacyHydratedGeneration === generation
      && incomplete === 0,
    catalogOrder: ordered ? 'retained' as const : 'incomplete' as const }
}

/** Compare-and-set a new capture only after canonical admission created its
 * root/alias. This operation invalidates readiness; it cannot grant publication.
 */
export async function advanceT3Capture(tx: Prisma.TransactionClient, input: T3SourceIdentity & {
  previousGeneration: string | null; captureGeneration: string;
}) {
  const root = await lockT3Source(tx, input)
  requireT3(root.captureGeneration === input.previousGeneration, 'T3_CAPTURE_GENERATION_CONFLICT')
  requireT3(input.captureGeneration !== root.captureGeneration && input.captureGeneration.trim().length > 0,
    'T3_CAPTURE_GENERATION_REUSED')
  await tx.executorT3SourceRoot.update({ where: { executorId_physicalRootKey: {
    executorId: input.executorId, physicalRootKey: input.physicalRootKey,
  } }, data: { captureGeneration: input.captureGeneration,
    catalogCompleteGeneration: null, legacyHydratedGeneration: null } })
  // Explicit as well as trigger-enforced: unseen identities, aliases and
  // tombstones survive, while an old hydration cannot certify this generation.
  await tx.executorT3SessionSource.updateMany({ where: { executorId: input.executorId,
    environmentId: input.environmentId, physicalRootKey: input.physicalRootKey },
  data: { legacyHydratedGeneration: null } })
  return { generation: input.captureGeneration, state: 'incomplete' as const }
}
