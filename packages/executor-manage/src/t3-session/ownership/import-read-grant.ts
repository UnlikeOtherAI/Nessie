import { Prisma } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { lockExecutorConnection } from '../../executor-daemon-proof.js'
import { grantSelection, importRefused, importUnavailable, requireActiveImportGrant, retainedImportSelectionKey,
  selectEntitledRetainedImportThreads, requireCurrentImportCapture } from './import-authority.js'

export type RetainedT3ReadGrantInput = {
  grantId: string; executorId: string; environmentId: string;
  physicalRootKey: string; captureGeneration: string;
} & ({ scope: 'whole_source'; threadId?: never } | { scope: 'exact_thread'; threadId: string })

/** Credential broker admission, distinct from publication. Keep this transaction
 * open through issuing the finite credential. No pairing-owner substitution and
 * no catalog lease can authorize a transcript credential.
 */
export async function consumeRetainedT3ReadGrant(tx: Prisma.TransactionClient,
  input: RetainedT3ReadGrantInput, actor: AuthorizedActionContext) {
  await lockExecutorConnection(tx, input.executorId)
  const locked = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT id FROM executor_t3_import_grants WHERE id = ${input.grantId}::uuid FOR SHARE
  `)
  if (locked.length !== 1) importRefused()
  const { grant, human, executor } = await requireActiveImportGrant(tx, actor, input.grantId)
  if (input.executorId !== grant.executorId || input.environmentId !== grant.environmentId
    || input.physicalRootKey !== grant.physicalRootKey
      || input.captureGeneration !== grant.captureGeneration) importRefused()
  if (executor.status !== 'online') importUnavailable()
  await requireCurrentImportCapture(tx, grant)
  const selection = grantSelection(grant)
  if (input.scope === 'whole_source') {
    if (input.threadId !== undefined || selection.kind !== 'whole_source') importRefused()
  } else if (input.scope === 'exact_thread' && input.threadId) {
    await selectEntitledRetainedImportThreads(tx, actor, grant.id, [input.threadId])
  } else importRefused()
  const lease = await tx.executorT3ImportReadLease.findFirst({ where: { grantId: grant.id,
    revokedAt: null, expiresAt: { gt: new Date() }, localCheckedAt: { gt: new Date(Date.now() - 60_000) },
    connectionEpoch: executor.activeConnectionEpoch,
    ...(input.scope === 'whole_source' ? { purpose: 'capture' }
      : { purpose: 'read', threadIds: { has: input.threadId } }) }, orderBy: { expiresAt: 'desc' } })
  if (!lease) importUnavailable()
  return Object.freeze({ grantId: grant.id, generation: grant.generation, subject: grant.subject,
    organizationId: grant.organizationId, teamId: grant.teamId, userId: grant.userId,
    selectionKey: retainedImportSelectionKey(grant), basis: 'prospective-import-grant' as const,
    legacyCopyProvenance: 'not_attested_by_original_source' as const,
    grantExpiresAt: grant.expiresAt, leaseExpiresAt: lease.expiresAt,
    expiresAt: new Date(Math.min(lease.expiresAt.getTime(), human.recheckBy.getTime(), grant.expiresAt.getTime())) })
}
