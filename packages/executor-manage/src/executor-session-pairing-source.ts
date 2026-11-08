import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import type { ExecutorSessionPairingSource } from '@nessie/schemas'

/** Pairing references only. They neither admit a human nor associate an observed session. */
export const executorSessionPairingSource = async (
  tx: Prisma.TransactionClient, executorId: string,
): Promise<ExecutorSessionPairingSource | undefined> => {
  const executor = await tx.executor.findUnique({ where: { id: executorId }, include: {
    organization: { select: { externalOrgId: true } }, pairingOwner: { select: { uoaSub: true } },
    privateSessionOwner: true,
  } })
  if (!executor?.machinePublicKey || executor.scopeKind !== 'private') return undefined
  const enrollment = await tx.executorEnrollment.findFirst({ where: { executorId,
    consumedAt: { not: null }, pendingPublicKey: executor.machinePublicKey }, orderBy: { createdAt: 'asc' } })
  const code = enrollment ? null : await tx.executorPairingCode.findFirst({ where: { executorId,
    confirmedAt: { not: null }, rejectedAt: null, machinePublicKey: executor.machinePublicKey },
  orderBy: { createdAt: 'asc' } })
  const acceptedPairing = enrollment ? { kind: 'enrollment' as const, id: enrollment.id }
    : code ? { kind: 'code' as const, id: code.id } : null
  if (!acceptedPairing) return undefined
  const base = { executorId, acceptedPairing,
    machinePublicKeyDigest: createHash('sha256').update(executor.machinePublicKey).digest('hex') }
  if (executor.organization.externalOrgId === null) {
    return executor.pairingOwner.uoaSub === null && !executor.privateSessionOwner
      ? { ...base, kind: 'unbound_local' } : undefined
  }
  const owner = executor.privateSessionOwner
  if (!owner || owner.invalidatedAt || owner.ownerUserId !== executor.pairingOwnerUserId
    || owner.ownerUoaSubject !== executor.pairingOwner.uoaSub
    || owner.organizationId !== executor.organizationId
      || owner.externalOrgId !== executor.organization.externalOrgId) {
    return undefined
  }
  return { ...base, kind: 'bound', originalOwnerGeneration: owner.generationId }
}
