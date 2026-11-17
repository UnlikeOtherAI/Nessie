import { Prisma } from '@prisma/client'
import type { ExecutorPairingPollRequest } from '@nessie/schemas'
import { pairingDigest, revokePairingExecutor } from './executor-code-proof.js'
import type { ExecutorPairingDecision } from './executor-code-confirmation.js'
import type { PairingAudit } from './executor-code-pairing.js'
import type { ExecutorLeaseRef } from './executor-conversation-lease.js'

/**
 * A cancellation can arrive before a lost mint finishes, or after an older
 * release swept its receipt. The caller holds the attempt lock and has verified
 * this key's cancellation signature. Record a rejected attempt so a delayed mint
 * cannot reopen it. This is never an accepted pairing or session authority.
 */
export const cancelUnrecordedPairing = async (
  tx: Prisma.TransactionClient, input: ExecutorPairingPollRequest, machinePublicKey: string,
  audit: PairingAudit, now: Date,
): Promise<ExecutorPairingDecision & { ended: ExecutorLeaseRef[] }> => {
  const fingerprint = pairingDigest(machinePublicKey)
  await tx.$executeRaw(Prisma.sql`
    SELECT pg_advisory_xact_lock(hashtextextended(${`executor-key:${fingerprint}`}, 0))
  `)
  const executor = await tx.executor.findUnique({ where: { machineKeyFingerprint: fingerprint } })
  let ended: ExecutorLeaseRef[] = []
  let changedExecutorId: string | null = null
  if (executor && executor.status !== 'revoked') {
    ended = await revokePairingExecutor(tx, executor.id, undefined, { discardUnseen: true })
    changedExecutorId = executor.id
    await audit(tx, { action: 'executor.pairing.rejected', executorId: executor.id,
      organizationId: executor.organizationId, userId: executor.pairingOwnerUserId })
  }
  await tx.executorPairingCode.create({ data: {
    id: input.pairingId, machinePublicKey, fingerprint,
    codeVerifier: `cancelled:${input.pairingId}`,
    requestDigest: pairingDigest(`cancelled:${input.pairingId}:${machinePublicKey}`),
    machineName: '', descriptor: {}, expiresAt: now, rejectedAt: now,
    // In particular, never reconstruct confirmedAt, claimDigest or executorId.
  } })
  return { ended, changedExecutorId, response: { pairingId: input.pairingId,
    fingerprint, expiresAt: now.toISOString(), status: 'rejected' } }
}
