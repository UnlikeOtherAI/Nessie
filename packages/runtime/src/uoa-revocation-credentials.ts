import type { Prisma } from '@prisma/client'

/** Revoke only captured immutable proof. Refresh successors and unrelated orgs survive. */
export const revokeCapturedUoaCredentials = async (
  tx: Prisma.TransactionClient, proofIds: string[], now: Date,
): Promise<void> => {
  if (!proofIds.length) return
  await tx.uoaAssuranceCredential.updateMany({
    where: { id: { in: proofIds }, revokedAt: null }, data: { revokedAt: now },
  })
  const currentFamilies = await tx.uoaSessionCredential.findMany({
    where: { assuranceCredentialId: { in: proofIds } }, select: { familyId: true },
  })
  if (currentFamilies.length) {
    const familyId = { in: currentFamilies.map((row) => row.familyId) }
    const sessions = await tx.refreshToken.findMany({ where: { familyId }, select: { sessionId: true } })
    await tx.refreshToken.updateMany({ where: { familyId, revokedAt: null }, data: { revokedAt: now } })
    await tx.authSession.updateMany({ where: { id: { in: sessions.map((row) => row.sessionId) }, revokedAt: null },
      data: { revokedAt: now } })
  }
  const captured = proofIds.map((id) => ({ uoaIdentity: { path: ['assuranceCredentialId'], equals: id } }))
  await tx.agentAccessCredential.updateMany({ where: { OR: captured, revokedAt: null }, data: { revokedAt: now } })
  await tx.voiceDeviceCredential.updateMany({ where: { OR: captured, revokedAt: null }, data: { revokedAt: now } })
}
