import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { lockExecutorConnection } from '../../executor-daemon-proof.js'
import { importDigest, importRefused, importUnavailable, grantSelection, requireActiveImportGrant,
  retainedImportSelectionKey, requireCurrentImportCapture,
  selectEntitledRetainedImportThreads } from './import-authority.js'

export interface T3CatalogPublicationAdmission {
  readonly grantId: string
  readonly executorId: string
  readonly environmentId: string
  readonly physicalRootKey: string
  readonly captureGeneration: string
  readonly selectionKey: string
  readonly threadIds: readonly string[]
  readonly purpose: 'catalog-publish'
}

/** T07's transaction owns the final catalog write. Keep this same transaction
 * open through publication: the row lock serializes consumption with withdrawal.
 * The actor must already carry current canonical human admission.
 */
export async function consumeT3CatalogPublication(tx: Prisma.TransactionClient,
  input: T3CatalogPublicationAdmission, actor: AuthorizedActionContext) {
  return consumePublication(tx, input, actor, false)
}

/** T07 may use this only at page zero/entry zero (or empty completion), while
 * holding its exact source-root lock. It authorizes a new whole-source capture,
 * never certifies readiness. Caller performs its generation CAS, then uses the
 * strict publication consumer before mapping/page writes and final commit.
 */
export async function consumeT3CatalogCaptureTransition(tx: Prisma.TransactionClient,
  input: T3CatalogPublicationAdmission, actor: AuthorizedActionContext) {
  return consumePublication(tx, input, actor, true)
}

async function consumePublication(tx: Prisma.TransactionClient,
  input: T3CatalogPublicationAdmission, actor: AuthorizedActionContext, transition: boolean) {
  await lockExecutorConnection(tx, input.executorId)
  const locked = await tx.$queryRaw<{ id: string }[]>(transition ? Prisma.sql`
    SELECT id FROM executor_t3_import_grants WHERE id = ${input.grantId}::uuid FOR UPDATE
  ` : Prisma.sql`
    SELECT id FROM executor_t3_import_grants WHERE id = ${input.grantId}::uuid FOR SHARE
  `)
  if (locked.length !== 1 || input.purpose !== 'catalog-publish') importRefused()
  const { grant, human, executor } = await requireActiveImportGrant(tx, actor, input.grantId)
  if (input.executorId !== grant.executorId || input.environmentId !== grant.environmentId
    || input.physicalRootKey !== grant.physicalRootKey || input.captureGeneration !== grant.captureGeneration
    || input.selectionKey !== retainedImportSelectionKey(grant)) importRefused()
  await selectEntitledRetainedImportThreads(tx, actor, grant.id, input.threadIds)
  const lease = await tx.executorT3ImportReadLease.findFirst({ where: { grantId: grant.id,
    purpose: 'publish', revokedAt: null, expiresAt: { gt: new Date() },
    connectionEpoch: executor.activeConnectionEpoch, localCheckedAt: { gt: new Date(Date.now() - 60_000) } } })
  if (!lease || executor.status !== 'online') importUnavailable()
  const selection = grantSelection(grant)
  if (transition) {
    if (selection.kind !== 'whole_source') importRefused()
  } else await requireCurrentImportCapture(tx, grant)
  return Object.freeze({ grantId: grant.id, generation: grant.generation, subject: grant.subject,
    organizationId: grant.organizationId, teamId: grant.teamId, userId: grant.userId,
    selectionKey: input.selectionKey, basis: 'prospective-import-grant' as const,
    expiresAt: new Date(Math.min(grant.expiresAt.getTime(), lease.expiresAt.getTime(), human.recheckBy.getTime())),
    selectionScope: selection.kind === 'whole_source' ? 'whole_source' as const : 'threads' as const,
    ...(selection.kind === 'threads' ? { expectedThreadCount: selection.threadIds.length,
      selectedThreadIds: Object.freeze([...selection.threadIds]) } : {}),
    legacyCopyProvenance: 'not_attested_by_original_source' as const })
}

/** The importer cannot stamp the current pairing owner onto first-seen history.
 * Session and source mapping are created together; the first insert already has
 * the immutable import marker excluded by every legacy/native session predicate.
 */
export async function admitRetainedT3SessionMapping(tx: Prisma.TransactionClient,
  input: Omit<T3CatalogPublicationAdmission, 'threadIds'> & {
    threadId: string; title: string; sourceStorageKey: string; sourceSchemaVersion: number;
    sourceMigrationRef: string | null; sourceState: 'active' | 'archived' | 'deleted'; projectRef: string | null;
  }, actor: AuthorizedActionContext) {
  const admission = await consumeT3CatalogPublication(tx, { ...input, threadIds: [input.threadId] }, actor)
  const identity = { executorId: input.executorId, environmentId: input.environmentId, threadId: input.threadId }
  const previous = await tx.executorT3SessionSource.findUnique({ where: { executorId_environmentId_threadId: identity },
    include: { session: { select: { importGrant: { select: {
      databaseIdentity: true, environmentIdentity: true,
    } } } } } })
  if (previous) {
    const original = previous.session.importGrant
    const grant = await tx.executorT3ImportGrant.findUniqueOrThrow({ where: { id: admission.grantId } })
    if (!original || original.databaseIdentity !== grant.databaseIdentity
      || original.environmentIdentity !== grant.environmentIdentity
        || previous.physicalRootKey !== input.physicalRootKey
      || previous.sourceStorageKey !== input.sourceStorageKey) importRefused()
    return { sessionId: previous.sessionId, ...admission }
  }
  if (![54, 80].includes(input.sourceSchemaVersion)) importRefused()
  const sessionId = randomUUID()
  const ownerKey = `sha256:${importDigest({ basis: admission.basis, grantId: admission.grantId,
    subject: admission.subject, teamId: admission.teamId, ...identity })}`
  await tx.executorHostSession.create({ data: { executorId: input.executorId, sessionId,
    importGrantId: admission.grantId, ownerKey, title: input.title, agent: 't3', root: '', status: 'idle',
    reportedAt: new Date(), requestedUntil: new Date(0) } })
  await tx.executorT3SessionSource.create({ data: { ...identity, sessionId,
    sourceKind: input.sourceSchemaVersion === 80 ? 't3_v2' : 't3_v1', sourceSchemaVersion: input.sourceSchemaVersion,
    sourceStorageKey: input.sourceStorageKey, sourceMigrationRef: input.sourceMigrationRef,
    sourceState: input.sourceState, projectRef: input.projectRef, physicalRootKey: input.physicalRootKey,
    captureGeneration: input.captureGeneration, importState: 'importing', handoffState: 'history_only' } })
  return { sessionId, ...admission }
}
