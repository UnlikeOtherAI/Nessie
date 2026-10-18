import type { Prisma } from '@prisma/client'
import { revokeCapturedExecutorGrants } from './uoa-executor-grant-revocation.js'

/** Revoke only captured immutable proof. Refresh successors and unrelated orgs survive. */
export const revokeCapturedUoaCredentials = async (
  tx: Prisma.TransactionClient, proofIds: string[], now: Date,
): Promise<void> => {
  if (!proofIds.length) return
  await tx.uoaAssuranceCredential.updateMany({
    where: { id: { in: proofIds }, revokedAt: null }, data: { revokedAt: now },
  })
  await revokeCapturedExecutorGrants(tx, proofIds, now)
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
  await tx.voiceSession.updateMany({ where: { uoaAssuranceCredentialId: { in: proofIds }, status: 'active' },
    data: { status: 'ended', endedAt: now } })
  await tx.deviceToken.updateMany({ where: { OR: captured, inactiveAt: null }, data: { inactiveAt: now } })
  await tx.webPushSubscription.updateMany({ where: { OR: captured, inactiveAt: null }, data: { inactiveAt: now } })
  const personal = await tx.executorPersonalInferenceDelegation.findMany({
    where: { OR: captured, revokedAt: null }, select: { id: true },
  })
  if (personal.length) {
    const delegationIds = { in: personal.map(row => row.id) }
    await tx.executorPersonalInferenceDelegation.updateMany({ where: { id: delegationIds, revokedAt: null },
      data: { revokedAt: now, receiptOnlyAt: now } })
    // Retain the key and original namespace for historical receipt settlement.
    await tx.localInferenceHost.updateMany({ where: { personalDelegationId: delegationIds, revokedAt: null },
      data: { revokedAt: now, lastSeenAt: null } })
  }
  // Pairing keys establish machine custody. They do not grant their former
  // owner's human authority, and shared users' current grants must survive.
}
