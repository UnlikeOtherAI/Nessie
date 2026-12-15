import type { ExecutorT3ImportGrant, ExecutorT3ImportReadLease, Prisma } from '@prisma/client'
import { RetainedImportOperationBindingSchema, type RetainedImportOperationBinding } from '@nessie/schemas'
import { importDigest, importRefused } from './import-authority.js'
import { readT3OperationReferenceStatus } from '../authorization/operation-admission.js'

/** The nonce's immutable leaseId binds its native signature to this tuple. No
 * daemon-supplied digest can replace the persisted operation or its live relay.
 * Source checks never take a credential-family lock (family -> executor order).
 */
export async function requireImportOperationBinding(tx: Prisma.TransactionClient,
  grant: ExecutorT3ImportGrant, lease: ExecutorT3ImportReadLease,
  supplied: RetainedImportOperationBinding | undefined) {
  if (lease.operationBinding == null) {
    if (supplied !== undefined) importRefused()
    return
  }
  const binding = RetainedImportOperationBindingSchema.parse(lease.operationBinding)
  if (!supplied || importDigest(binding) !== importDigest(supplied) || lease.purpose !== 'catalog') importRefused()
  const relay = await tx.executorT3Relay.findUnique({ where: { executorId_environmentId_correlationId: {
    executorId: grant.executorId, environmentId: grant.environmentId, correlationId: binding.correlationId } } })
  if (!relay || relay.requestDigest !== binding.relayRequestDigest || relay.connectionEpoch !== lease.connectionEpoch
    || relay.expiresAt.getTime() <= Date.now() || !['queued', 'offered', 'responding'].includes(relay.state)
    || !relay.requestCiphertext) importRefused()
  const wrapper = relay.authorityReference
  if (!wrapper || typeof wrapper !== 'object' || Array.isArray(wrapper) || wrapper.version !== 1) importRefused()
  const status = await readT3OperationReferenceStatus(tx, wrapper.credential)
  if (!status.current || !status.expiresAt || status.expiresAt.getTime() <= Date.now()) importRefused()
}
