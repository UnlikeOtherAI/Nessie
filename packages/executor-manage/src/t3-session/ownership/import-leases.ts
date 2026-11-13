import { Prisma, type PrismaClient } from '@prisma/client'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import { RetainedImportLeaseInputSchema, RetainedImportLeaseCheckSchema,
  type AuthorizedActionContext, type RetainedImportLeaseInput, type RetainedImportLeaseCheck } from '@nessie/schemas'
import { authorizeExecutorDaemonControlCall } from '../../executor-daemon.js'
import { grantSelection, importDigest, importRefused, importSelectionContains, prepareImportHuman,
  requireActiveImportGrant, requireCurrentImportCapture, selectEntitledRetainedImportThreads,
  retainedImportSelectionKey } from './import-authority.js'
import { issueRetainedImportLease } from './import-lease-issuer.js'
import { requireImportOperationBinding } from './import-operation-binding.js'
import { requireRetainedIssuer } from './import-issuer-authority.js'
import { consumeRetainedImportLiveProof } from './import-verification.js'

/** Broker admission for one finite operation. This descriptor grants no execution
 * and is never returned by a general environment/bootstrap credential exchange.
 */
export async function createRetainedImportReadLease(db: PrismaClient, actor: AuthorizedActionContext,
  raw: RetainedImportLeaseInput) {
  const input = RetainedImportLeaseInputSchema.parse(raw)
  const enteredAt = Date.now()
  return db.$transaction(tx => issueRetainedImportLease(tx, actor, input, enteredAt + 60_000))
}

/** A fresh backend check at every host boundary; expiry never slides. Same
 * lease/token retries are read-only. A new connection epoch requires new admission.
 */
export async function checkRetainedImportReadLease(db: PrismaClient, admission: HumanAuthorityAdmission,
  raw: RetainedImportLeaseCheck) {
  const input = RetainedImportLeaseCheckSchema.parse(raw)
  const { signature, ...payload } = input
  const control = { ...input, signature, payload, type: 'retained_import' as const }
  const original = await authorizeExecutorDaemonControlCall(db, control, async tx => {
    const lease = await tx.executorT3ImportReadLease.findFirst({ where: { id: input.leaseId,
      grantId: input.grantId, tokenDigest: importDigest(input.token), revokedAt: null,
      expiresAt: { gt: new Date() }, grant: { executorId: input.executorId, revokedAt: null } } })
    if (!lease) importRefused()
    return lease.humanAuthority
  })
  const actor = await prepareImportHuman(admission, original)
  return authorizeExecutorDaemonControlCall(db, control, async tx => {
    // Hold revocation/generation cascades until this signed check commits. The
    // enclosing daemon verifier already holds the executor lock; no family lock.
    await tx.$queryRaw(Prisma.sql`SELECT id FROM executor_t3_import_grants WHERE id = ${input.grantId}::uuid FOR SHARE`)
    const { grant } = await requireActiveImportGrant(tx, actor, input.grantId)
    const lease = await tx.executorT3ImportReadLease.findFirst({ where: { id: input.leaseId,
      grantId: grant.id, tokenDigest: importDigest(input.token), revokedAt: null, expiresAt: { gt: new Date() } } })
    if (!lease || lease.purpose !== input.purpose || lease.connectionEpoch.toString() !== input.connectionEpoch
      || input.generation !== grant.generation || input.sourceOwnerGeneration !== grant.sourceOwnerGeneration
      || input.executorId !== grant.executorId
      || importDigest(input.source) !== importDigest({ executorId: grant.executorId,
        environmentId: grant.environmentId, physicalRootKey: grant.physicalRootKey,
          admittedRootKey: grant.admittedRootKey,
        databaseIdentity: grant.databaseIdentity, environmentIdentity: grant.environmentIdentity,
        captureGeneration: grant.captureGeneration })) importRefused()
    await requireImportOperationBinding(tx, grant, lease, input.operationBinding)
    if (lease.purpose === 'catalog' || lease.purpose === 'read') await requireCurrentImportCapture(tx, grant)
    const selection = grantSelection(grant)
    if (input.selectionKey !== retainedImportSelectionKey(grant, selection)) importRefused()
    if (input.threadId) {
      if (input.operationBinding?.scope.kind === 'thread'
        && input.threadId !== input.operationBinding.scope.threadId) importRefused()
      if (!importSelectionContains(grantSelection(grant), input.threadId)
        || lease.purpose === 'read' && !lease.threadIds.includes(input.threadId)) importRefused()
      await selectEntitledRetainedImportThreads(tx, actor, grant.id, [input.threadId])
    }
    const { issuer } = await requireRetainedIssuer(tx, actor, grant.issuerEnrollmentId, true)
    const checkedAt = await consumeRetainedImportLiveProof(tx, grant, issuer, input.liveProof, 'recheck', lease.id)
    await tx.executorT3ImportReadLease.updateMany({ where: { id: lease.id,
      OR: [{ localCheckedAt: null }, { localCheckedAt: { lt: checkedAt } }] }, data: { localCheckedAt: checkedAt } })
    await requireImportOperationBinding(tx, grant, lease, input.operationBinding)
    if (lease.expiresAt.getTime() <= Date.now()) importRefused()
    return { basis: 'prospective_import' as const, expiresAt: lease.expiresAt.toISOString(), selection,
      selectionKey: input.selectionKey, generation: grant.generation,
      ...(input.operationBinding ? { operationBinding: input.operationBinding } : {}),
      legacyCopyProvenance: 'not_attested_by_original_source' as const }
  })
}
