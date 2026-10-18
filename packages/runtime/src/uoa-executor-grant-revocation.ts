import type { Prisma } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'

/** Withdraw exact human sources without revoking machine custody or another source's work. */
export const revokeCapturedExecutorGrants = async (
  tx: Prisma.TransactionClient, proofIds: readonly string[], now: Date,
): Promise<void> => {
  if (!proofIds.length) return
  const captured = proofIds.flatMap(id => [
    { humanAuthority: { path: ['actionContext', 'uoaIdentity', 'assuranceCredentialId'], equals: id } },
    { humanAuthority: { path: ['actionContext', 'authorizerOrigin', 'uoaIdentity', 'assuranceCredentialId'], equals: id } },
  ])
  await tx.executorCommand.updateMany({ where: { OR: captured, cancelRequestedAt: null,
    state: { in: ['leased', 'accepted', 'started'] } }, data: { cancelRequestedAt: now } })
  const bindings = await tx.executorBinding.findMany({ where: { OR: captured },
    select: { leaseId: true, sessionId: true } })
  const allWithdrawn = async (rows: { humanAuthority: unknown }[]): Promise<boolean> => {
    if (!rows.length) return false
    const required = rows.map(row => {
      const parsed = AuthorizedActionContextSchema.safeParse(row.humanAuthority)
      if (!parsed.success) return []
      const source = parsed.data.actionContext
      return [source.uoaIdentity?.assuranceCredentialId,
        source.authorizerOrigin?.uoaIdentity?.assuranceCredentialId].filter((id): id is string => Boolean(id))
    })
    if (required.some(ids => ids.length === 0)) return false
    const proofs = await tx.uoaAssuranceCredential.findMany({ where: { id: { in: [...new Set(required.flat())] } },
      select: { id: true, revokedAt: true, expiresAt: true } })
    const current = new Map(proofs.map(proof => [proof.id, proof]))
    // Previous revocation batches count too; the last valid successor must close
    // this namespace when withdrawn without stopping it while still healthy.
    return required.every(ids => ids.some(id => {
      const proof = current.get(id)
      return !proof || proof.revokedAt !== null || proof.expiresAt.getTime() <= now.getTime()
    }))
  }
  const leaseIds = [...new Set(bindings.flatMap(binding => binding.leaseId ? [binding.leaseId] : []))]
  for (const id of leaseIds) {
    const sources = await tx.executorBinding.findMany({ where: { leaseId: id }, select: { humanAuthority: true } })
    if (await allWithdrawn(sources)) await tx.executorConversationLease.updateMany({ where: { id, endedAt: null },
      data: { endedAt: now, endedReason: 'access_revoked' } })
  }
  const sessionIds = [...new Set(bindings.flatMap(binding => binding.sessionId ? [binding.sessionId] : []))]
  for (const id of sessionIds) {
    const sources = await tx.executorBinding.findMany({ where: { sessionId: id }, select: { humanAuthority: true } })
    if (await allWithdrawn(sources)) await tx.executorSession.updateMany({
      where: { id, status: { in: ['pending', 'active'] } }, data: { status: 'stopped' } })
  }
}
