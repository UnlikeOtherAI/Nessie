import { Prisma, type PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, ExecutorPairingReuseRequest } from '@nessie/schemas'
import { assertPairingProof, assertPairingTimestamp, lockPairing, pairingUnavailable,
  revokePairingExecutor, type ExecutorPairingLeaseNotice } from './executor-code-proof.js'
import type { ExecutorPairingDecision } from './executor-code-confirmation.js'
import { pairingClaimFor, connectionClaimDigest, type PairingNames } from './executor-code-claim.js'
import type { PairingAudit } from './executor-code-pairing.js'
import type { ExecutorLeaseRef } from './executor-conversation-lease.js'
import { getExecutorForUser } from './executor-records.js'

/** Both local keys agree on one exact accepted attempt and its retained connection. */
export const reuseExecutorCodePairing = async (
  prisma: PrismaClient, input: ExecutorPairingReuseRequest, names: PairingNames, audit: PairingAudit,
  onLeasesEnded?: ExecutorPairingLeaseNotice, now = new Date(),
): Promise<ExecutorPairingDecision> => {
  assertPairingTimestamp(input.timestamp, now)
  const { signature, retainedSignature, ...payload } = input
  let ended: ExecutorLeaseRef[] = []
  const changedExecutorId = await prisma.$transaction(async tx => {
    await lockPairing(tx, input.pairingId)
    // All lifecycle writers use these locks. Stable order also covers opposing reuse requests.
    for (const id of [...new Set([input.executorId, input.retainedExecutorId])].sort()) {
      await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`executor:${id}`}, 0))`)
    }
    const pairing = await tx.executorPairingCode.findUnique({
      where: { id: input.pairingId }, include: { executor: true },
    })
    const retained = await tx.executor.findUnique({ where: { id: input.retainedExecutorId } })
    const redundant = pairing?.executor
    if (!pairing || !redundant || !retained?.machinePublicKey || retained.removedAt
      || retained.status === 'revoked' || retained.status === 'pending_pairing'
      || retained.id === redundant.id || input.executorId !== redundant.id
      || !pairing.confirmedAt || input.claimDigest !== pairing.claimDigest
      || input.machinePublicKey && input.machinePublicKey !== pairing.machinePublicKey
      || retained.organizationId !== redundant.organizationId || retained.pairingTeamId !== redundant.pairingTeamId
      || retained.pairingOwnerUserId !== redundant.pairingOwnerUserId) pairingUnavailable()
    assertPairingProof(pairing.machinePublicKey, 'nessie.executor.pairing.reuse.v1', payload, signature)
    assertPairingProof(retained.machinePublicKey, 'nessie.executor.pairing.reuse.v1', payload, retainedSignature)
    if (pairing.reusedAt) {
      if (pairing.retainedExecutorId !== retained.id) pairingUnavailable()
      return null
    }
    // Explicit cancellation is terminal; it cannot be relabelled as successful reuse.
    if (pairing.rejectedAt || redundant.status === 'revoked' || redundant.removedAt) pairingUnavailable()
    ended = await revokePairingExecutor(tx, redundant.id, 'This computer was already connected to the team.',
      { discardUnseen: true })
    await tx.executorPairingCode.update({ where: { id: pairing.id }, data: {
      rejectedAt: now, reusedAt: now, retainedExecutorId: retained.id,
    } })
    await audit(tx, { action: 'executor.pairing.reused', executorId: redundant.id,
      organizationId: redundant.organizationId, userId: redundant.pairingOwnerUserId })
    return redundant.id
  })
  if (ended.length > 0) await onLeasesEnded?.(ended)
  // The original poll proof cannot be manufactured from a reuse signature.
  // Read the committed outcome directly after both proofs were checked above.
  const pairing = await prisma.executorPairingCode.findUniqueOrThrow({
    where: { id: input.pairingId }, include: { retainedExecutor: true },
  })
  const retained = pairing.retainedExecutor
  if (!retained || retained.status === 'revoked' || retained.removedAt) pairingUnavailable()
  return { changedExecutorId, response: {
    status: 'reused', pairingId: pairing.id, fingerprint: pairing.fingerprint,
    expiresAt: pairing.expiresAt.toISOString(),
    reusedConnection: await pairingClaimFor(retained, connectionClaimDigest(retained), names),
  } }
}

/** The browser follows only a target its current human reader can still see. */
export const readExecutorPairingOutcome = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, pairingId: string,
): Promise<{ status: 'waiting' | 'cancelled' | 'reused'; retainedExecutorId?: string }> => {
  const pairing = await prisma.executorPairingCode.findUnique({
    where: { id: pairingId }, include: { executor: true },
  })
  // The attempt's own row is removed once it is cancelled or reused; its owner still reads how it ended.
  if (actor.actor.actorType !== 'user' || !pairing?.executor
    || pairing.executor.pairingOwnerUserId !== actor.actor.actorId
    || !await getExecutorForUser(prisma, actor, pairing.executor.id, { includeRemoved: true })) pairingUnavailable()
  if (pairing.reusedAt && pairing.retainedExecutorId) {
    const retained = await getExecutorForUser(prisma, actor, pairing.retainedExecutorId)
    if (retained && retained.executor.status !== 'revoked') {
      return { status: 'reused', retainedExecutorId: pairing.retainedExecutorId }
    }
  }
  return { status: pairing.rejectedAt || pairing.executor.status === 'revoked' ? 'cancelled' : 'waiting' }
}
