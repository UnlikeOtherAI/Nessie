import type { Prisma } from '@prisma/client'
import { RetainedImportLeaseSchema, RetainedImportOperationBindingSchema,
  type RetainedImportLease } from '@nessie/schemas'
import { consumeT3OperationReadGrantLedger, captureT3OperationReference,
  type T3OperationAdmission } from '../authorization/operation-admission.js'
import { importDigest, importRefused, requireActiveImportGrant } from './import-authority.js'
import { issueRetainedImportLease, retainedImportLeaseDescriptor } from './import-lease-issuer.js'
import { requireImportOperationBinding } from './import-operation-binding.js'

async function operationCatalogAdmission(tx: Prisma.TransactionClient, admission: T3OperationAdmission) {
  const ledger = await consumeT3OperationReadGrantLedger(tx, admission)
  const request = admission.request
  const relay = await tx.executorT3Relay.findUnique({ where: { executorId_environmentId_correlationId: {
    executorId: request.executorId, environmentId: request.environmentId, correlationId: ledger.correlationId } } })
  const reference = { version: 1, credential: captureT3OperationReference(admission), initiation: admission.initiation }
  if (!relay || relay.requestCiphertext === null || relay.expiresAt.getTime() <= Date.now()
    || !['queued', 'offered'].includes(relay.state) || relay.connectionEpoch.toString() !== request.connectionEpoch
    || relay.runtimeGeneration !== ledger.runtimeGeneration || ledger.correlationId !== request.correlationId
    || importDigest(relay.authorityReference) !== importDigest(reference)) importRefused()
  if (ledger.scopes.length === 0) importRefused()
  for (const scope of ledger.scopes) {
    if (scope.executorId !== relay.executorId || scope.environmentId !== relay.environmentId
      || scope.connectionEpoch !== relay.connectionEpoch.toString()) importRefused()
  }
  return { ledger, relay }
}

/** Called within the existing signed lane offer transaction, after its relay
 * exists. Only T08's registered admission may select the human and source grants.
 * The broker encrypts these descriptors in that relay's request spool and reuses
 * them verbatim. Expiry requires a new operation; replay never renews a lease.
 */
export async function consumeT3OperationCatalogLeases(tx: Prisma.TransactionClient,
  admission: T3OperationAdmission): Promise<RetainedImportLease[]> {
  const { ledger, relay } = await operationCatalogAdmission(tx, admission)
  const leases: RetainedImportLease[] = []
  for (const scope of ledger.scopes) {
    const source = scope.sourceGrant
    const operationBinding = RetainedImportOperationBindingSchema.parse({ requestDigest: ledger.requestDigest,
      relayRequestDigest: relay.requestDigest, correlationId: ledger.correlationId, scope: scope.scope })
    const lease = await issueRetainedImportLease(tx, ledger.actor, { grantId: source.grantId,
      purpose: 'catalog', captureGeneration: source.captureGeneration, projectIds: [],
      threadIds: scope.scope.kind === 'thread' ? [scope.scope.threadId] : [] },
    Math.min(new Date(ledger.expiresAt).getTime(), source.expiresAt.getTime(), relay.expiresAt.getTime()),
    operationBinding)
    if (lease.generation !== source.generation || lease.selectionKey !== source.selectionKey
      || lease.physicalRootKey !== source.physicalRootKey || lease.captureGeneration !== source.captureGeneration
      || lease.executorId !== scope.executorId || lease.environmentId !== scope.environmentId
      || scope.scope.kind === 'environment' && lease.selection.kind !== 'whole_source') importRefused()
    leases.push(lease)
  }
  return leases
}

/** Replay validates the saved descriptors against newly consumed actual scopes.
 * It never replaces a token, adds a scope, or renews expiry. Preserve array order.
 */
export async function consumeT3OperationCatalogLeaseReplay(tx: Prisma.TransactionClient,
  admission: T3OperationAdmission, saved: unknown): Promise<RetainedImportLease[]> {
  const { ledger, relay } = await operationCatalogAdmission(tx, admission)
  if (!Array.isArray(saved) || saved.length !== ledger.scopes.length) importRefused()
  const leases: RetainedImportLease[] = []
  for (const [index, scope] of ledger.scopes.entries()) {
    const lease = RetainedImportLeaseSchema.parse(saved[index])
    const source = scope.sourceGrant
    const expected = { requestDigest: ledger.requestDigest, relayRequestDigest: relay.requestDigest,
      correlationId: ledger.correlationId, scope: scope.scope }
    if (lease.grantId !== source.grantId || lease.generation !== source.generation
      || lease.selectionKey !== source.selectionKey || lease.physicalRootKey !== source.physicalRootKey
      || lease.captureGeneration !== source.captureGeneration || lease.purpose !== 'catalog'
      || !lease.operationBinding || importDigest(lease.operationBinding) !== importDigest(expected)) importRefused()
    const { grant } = await requireActiveImportGrant(tx, ledger.actor, source.grantId)
    const stored = await tx.executorT3ImportReadLease.findUnique({ where: { id: lease.leaseId } })
    if (!stored || stored.connectionEpoch !== relay.connectionEpoch) importRefused()
    const descriptor = retainedImportLeaseDescriptor(grant, stored, lease.token)
    if (importDigest(descriptor) !== importDigest(lease)) importRefused()
    await requireImportOperationBinding(tx, grant, stored, lease.operationBinding)
    leases.push(descriptor)
  }
  return leases
}
