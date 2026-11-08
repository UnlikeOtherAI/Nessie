import { randomBytes, randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { captureHumanAuthorityReference, type HumanAuthorityAdmission } from '@nessie/runtime'
import { RetainedImportLeaseInputSchema, RetainedImportLeaseSchema, RetainedImportLeaseCheckSchema,
  type AuthorizedActionContext, type RetainedImportLeaseInput, type RetainedImportLeaseCheck } from '@nessie/schemas'
import { authorizeExecutorDaemonControlCall } from '../../executor-daemon.js'
import { lockExecutorConnection } from '../../executor-daemon-proof.js'
import { grantSelection, importDigest, importRefused, importSelectionContains, prepareImportHuman,
  requireActiveImportGrant, selectEntitledRetainedImportThreads, retainedImportSelectionKey } from './import-authority.js'
import { requireRetainedIssuer } from './import-issuer-authority.js'
import { consumeRetainedImportLiveProof } from './import-verification.js'

/** Broker admission for one finite operation. This descriptor grants no execution
 * and is never returned by a general environment/bootstrap credential exchange.
 */
export async function createRetainedImportReadLease(db: PrismaClient, actor: AuthorizedActionContext,
  raw: RetainedImportLeaseInput) {
  const input = RetainedImportLeaseInputSchema.parse(raw)
  const enteredAt = Date.now()
  return db.$transaction(async tx => {
    const prior = await tx.executorT3ImportGrant.findUnique({ where: { id: input.grantId } })
    if (!prior) importRefused()
    await lockExecutorConnection(tx, prior.executorId)
    const { grant, human, executor } = await requireActiveImportGrant(tx, actor, input.grantId)
    if (grant.captureGeneration !== input.captureGeneration || executor.status !== 'online'
      || (input.purpose === 'read' && input.threadIds.length === 0)) importRefused()
    const originalSelection = grantSelection(grant)
    if (input.purpose === 'capture' && originalSelection.kind !== 'whole_source') importRefused()
    if (originalSelection.kind === 'threads'
      && input.projectIds.some(id => !originalSelection.projectIds.includes(id))) importRefused()
    await selectEntitledRetainedImportThreads(tx, actor, grant.id, input.threadIds)
    const now = new Date()
    const expiresAt = new Date(Math.min(enteredAt + 60_000, human.recheckBy.getTime(), grant.expiresAt.getTime()))
    if (expiresAt.getTime() <= now.getTime()) importRefused()
    const leaseId = randomUUID()
    const token = randomBytes(32).toString('base64url')
    await tx.executorT3ImportReadLease.create({ data: { id: leaseId, grantId: grant.id,
      tokenDigest: importDigest(token), purpose: input.purpose, threadIds: input.threadIds,
        projectIds: input.projectIds,
      humanAuthority: captureHumanAuthorityReference(actor), connectionEpoch: executor.activeConnectionEpoch,
      expiresAt, createdAt: now } })
    const selection = originalSelection
    return RetainedImportLeaseSchema.parse({ leaseId, token, grantId: grant.id, generation: grant.generation,
      executorId: grant.executorId, environmentId: grant.environmentId, physicalRootKey: grant.physicalRootKey,
      admittedRootKey: grant.admittedRootKey, databaseIdentity: grant.databaseIdentity,
      environmentIdentity: grant.environmentIdentity, captureGeneration: grant.captureGeneration,
      sourceOwnerGeneration: grant.sourceOwnerGeneration,
      localApprovalId: grant.localApprovalId,
      selection, selectionKey: retainedImportSelectionKey(grant, selection),
      purpose: input.purpose, expiresAt: expiresAt.toISOString(), basis: 'prospective_import',
      legacyCopyProvenance: grant.acceptedBaseline })
  })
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
    const selection = grantSelection(grant)
    if (input.selectionKey !== retainedImportSelectionKey(grant, selection)) importRefused()
    if (input.threadId) {
      if (!importSelectionContains(grantSelection(grant), input.threadId)
        || lease.purpose === 'read' && !lease.threadIds.includes(input.threadId)) importRefused()
      await selectEntitledRetainedImportThreads(tx, actor, grant.id, [input.threadId])
    }
    const { issuer } = await requireRetainedIssuer(tx, actor, grant.issuerEnrollmentId, true)
    const checkedAt = await consumeRetainedImportLiveProof(tx, grant, issuer, input.liveProof, 'recheck', lease.id)
    await tx.executorT3ImportReadLease.updateMany({ where: { id: lease.id,
      OR: [{ localCheckedAt: null }, { localCheckedAt: { lt: checkedAt } }] }, data: { localCheckedAt: checkedAt } })
    return { basis: 'prospective_import' as const, expiresAt: lease.expiresAt.toISOString(), selection,
      selectionKey: input.selectionKey, generation: grant.generation,
      legacyCopyProvenance: 'not_attested_by_original_source' as const }
  })
}
