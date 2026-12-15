import type { Prisma } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'

export const capturedExecutorSourcesWithdrawn = async (
  tx: Pick<Prisma.TransactionClient, 'uoaAssuranceCredential'>,
  rows: { humanAuthority: unknown }[], now: Date,
): Promise<boolean> => {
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
