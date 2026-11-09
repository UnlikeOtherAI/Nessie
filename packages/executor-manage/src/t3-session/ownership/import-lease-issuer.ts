import { randomBytes, randomUUID } from 'node:crypto'
import { Prisma, type ExecutorT3ImportGrant, type ExecutorT3ImportReadLease } from '@prisma/client'
import { captureHumanAuthorityReference } from '@nessie/runtime'
import { RetainedImportLeaseSchema, type AuthorizedActionContext, type RetainedImportLeaseInput,
  type RetainedImportOperationBinding } from '@nessie/schemas'
import { lockExecutorConnection } from '../../executor-daemon-proof.js'
import { grantSelection, importDigest, importRefused, requireActiveImportGrant,
  requireCurrentImportCapture, selectEntitledRetainedImportThreads,
  retainedImportSelectionKey } from './import-authority.js'

/** Transaction half shared by person admission, native activation and the sealed
 * operation producer. Callers cannot turn a DTO into an operation admission.
 */
export async function issueRetainedImportLease(tx: Prisma.TransactionClient, actor: AuthorizedActionContext,
  input: RetainedImportLeaseInput, deadline: number, operationBinding?: RetainedImportOperationBinding) {
  if (!Number.isFinite(deadline) || deadline <= Date.now()) importRefused()
  const prior = await tx.executorT3ImportGrant.findUnique({ where: { id: input.grantId } })
  if (!prior) importRefused()
  await lockExecutorConnection(tx, prior.executorId)
  await tx.$queryRaw(Prisma.sql`SELECT id FROM executor_t3_import_grants WHERE id = ${input.grantId}::uuid FOR SHARE`)
  const { grant, human, executor } = await requireActiveImportGrant(tx, actor, input.grantId)
  if (grant.captureGeneration !== input.captureGeneration || executor.status !== 'online'
    || (input.purpose === 'read' && input.threadIds.length === 0)
    || operationBinding && input.purpose !== 'catalog') importRefused()
  if (input.purpose === 'catalog' || input.purpose === 'read') await requireCurrentImportCapture(tx, grant)
  const selection = grantSelection(grant)
  if (input.purpose === 'capture' && selection.kind !== 'whole_source') importRefused()
  if (selection.kind === 'threads'
    && input.projectIds.some(id => !selection.projectIds.includes(id))) importRefused()
  await selectEntitledRetainedImportThreads(tx, actor, grant.id, input.threadIds)
  const now = new Date()
  const expiresAt = new Date(Math.min(deadline, now.getTime() + 60_000,
    human.recheckBy.getTime(), grant.expiresAt.getTime()))
  if (expiresAt.getTime() <= now.getTime()) importRefused()
  const leaseId = randomUUID()
  const token = randomBytes(32).toString('base64url')
  const stored = await tx.executorT3ImportReadLease.create({ data: { id: leaseId, grantId: grant.id,
    tokenDigest: importDigest(token), purpose: input.purpose, threadIds: input.threadIds,
    projectIds: input.projectIds, humanAuthority: captureHumanAuthorityReference(actor),
    connectionEpoch: executor.activeConnectionEpoch, expiresAt, createdAt: now,
    ...(operationBinding ? { operationBinding: operationBinding as Prisma.InputJsonObject } : {}) } })
  return retainedImportLeaseDescriptor(grant, stored, token)
}

/** Reconstruct only from canonical stored rows; the token is checked by its hash. */
export function retainedImportLeaseDescriptor(
  grant: ExecutorT3ImportGrant, stored: ExecutorT3ImportReadLease, token: string,
) {
  if (stored.grantId !== grant.id || stored.tokenDigest !== importDigest(token)
    || stored.revokedAt || stored.expiresAt.getTime() <= Date.now()) importRefused()
  const selection = grantSelection(grant)
  return RetainedImportLeaseSchema.parse({ leaseId: stored.id, token, grantId: grant.id, generation: grant.generation,
    executorId: grant.executorId, environmentId: grant.environmentId, physicalRootKey: grant.physicalRootKey,
    admittedRootKey: grant.admittedRootKey, databaseIdentity: grant.databaseIdentity,
    environmentIdentity: grant.environmentIdentity, captureGeneration: grant.captureGeneration,
    sourceOwnerGeneration: grant.sourceOwnerGeneration, localApprovalId: grant.localApprovalId,
    selection, selectionKey: retainedImportSelectionKey(grant, selection),
    purpose: stored.purpose, expiresAt: stored.expiresAt.toISOString(), basis: 'prospective_import',
    legacyCopyProvenance: grant.acceptedBaseline,
    ...(stored.operationBinding ? { operationBinding: stored.operationBinding } : {}) })
}
