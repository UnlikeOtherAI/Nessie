import { Prisma, type PrismaClient } from '@prisma/client'
import {
  type ExecutorPairingClaim, type ExecutorPairingPollResponse,
  type ExecutorPairingPollRequest, type ExecutorPairingDecisionRequest, type ExecutorPairingConnectionRequest,
} from '@nessie/schemas'
import {
  assertPairingProof, assertPairingTimestamp, lockPairing, pairingDigest,
  pairingUnavailable, revokePairingExecutor, type ExecutorPairingLeaseNotice,
} from './executor-code-proof.js'
import type { PairingAudit } from './executor-code-pairing.js'
import type { ExecutorLeaseRef } from './executor-conversation-lease.js'
import { ExecutorError, EXECUTOR_ERROR_CODES } from './executor-errors.js'
import { cancelUnrecordedPairing } from './executor-code-cancellation.js'
import { pairingClaimFor as claimFor, connectionClaimDigest, type PairingNames } from './executor-code-claim.js'
export type { PairingNames } from './executor-code-claim.js'

export const pollExecutorCodePairing = async (
  prisma: PrismaClient, input: ExecutorPairingPollRequest, names: PairingNames, now = new Date(),
): Promise<ExecutorPairingPollResponse> => {
  assertPairingTimestamp(input.timestamp, now)
  const pairing = await prisma.executorPairingCode.findUnique({
    where: { id: input.pairingId }, include: { executor: true, retainedExecutor: true },
  })
  if (!pairing) return recoverPairingOutcome(prisma, input, names, now)
  return retainedPairingOutcome(pairing, input, names, now)
}

type RetainedPairing = Prisma.ExecutorPairingCodeGetPayload<{ include: { executor: true; retainedExecutor: true } }>

const retainedPairingOutcome = async (
  pairing: RetainedPairing, input: ExecutorPairingPollRequest, names: PairingNames, now: Date,
): Promise<ExecutorPairingPollResponse> => {
  if (input.machinePublicKey && input.machinePublicKey !== pairing.machinePublicKey) pairingUnavailable()
  const { signature, ...payload } = input
  assertPairingProof(pairing.machinePublicKey, 'nessie.executor.pairing.poll.v1', payload, signature)
  const retained = pairing.retainedExecutor
  if (pairing.reusedAt && retained && retained.status !== 'revoked' && !retained.removedAt) {
    return { status: 'reused', pairingId: pairing.id, fingerprint: pairing.fingerprint,
      expiresAt: pairing.expiresAt.toISOString(),
      reusedConnection: await claimFor(retained, connectionClaimDigest(retained), names) }
  }
  // A claim activates the executor, so a claimed code reads `confirmed` and
  // the machine saves its pairing on this answer; nothing waits on it.
  const status = pairing.rejectedAt || pairing.executor?.status === 'revoked' ? 'rejected'
    : pairing.confirmedAt ? 'confirmed'
      : pairing.expiresAt <= now ? 'expired' : 'waiting'
  return {
    pairingId: pairing.id, fingerprint: pairing.fingerprint, expiresAt: pairing.expiresAt.toISOString(), status,
    ...(pairing.executor && pairing.claimDigest && status === 'confirmed'
      ? { claim: await claimFor(pairing.executor, pairing.claimDigest, names) } : {}),
  }
}

/** A swept code loses its receipt, never the canonical executor bound to its machine key. */
const recoverPairingOutcome = async (
  prisma: PrismaClient, input: ExecutorPairingPollRequest, names: PairingNames, now: Date,
): Promise<ExecutorPairingPollResponse> => {
  const machinePublicKey = input.machinePublicKey
  if (!machinePublicKey) pairingUnavailable()
  const { signature, ...payload } = input
  assertPairingProof(machinePublicKey, 'nessie.executor.pairing.poll.v1', payload, signature)
  const fingerprint = pairingDigest(machinePublicKey)
  const outcome = await prisma.$transaction(async tx => {
    // Match start/claim ordering, then recheck whether a concurrent mint won.
    await lockPairing(tx, input.pairingId)
    const pairing = await tx.executorPairingCode.findUnique({
      where: { id: input.pairingId }, include: { executor: true, retainedExecutor: true },
    })
    if (pairing) return { pairing, executor: null }
    await tx.$executeRaw(Prisma.sql`
      SELECT pg_advisory_xact_lock(hashtextextended(${`executor-key:${fingerprint}`}, 0))
    `)
    const executor = await tx.executor.findUnique({ where: { machineKeyFingerprint: fingerprint } })
    if (executor) {
      if (executor.machinePublicKey !== machinePublicKey) pairingUnavailable()
      return { pairing: null, executor }
    }
    // A different live attempt with this key cannot be mistaken for expiry.
    if (await tx.executorPairingCode.findFirst({ where: {
      fingerprint, expiresAt: { gt: now }, rejectedAt: null,
    }, select: { id: true } })) pairingUnavailable()
    return { pairing: null, executor: null }
  })
  if (outcome.pairing) return retainedPairingOutcome(outcome.pairing, input, names, now)
  const executor = outcome.executor
  const response = { pairingId: input.pairingId, fingerprint, expiresAt: now.toISOString() }
  if (!executor) return { ...response, status: 'expired' }
  if (executor.status === 'revoked' || executor.status === 'pending_pairing') {
    return { ...response, status: 'rejected' }
  }
  return { ...response, status: 'confirmed', claim: await claimFor(executor, connectionClaimDigest(executor), names) }
}

/** A machine's answer, and the executor whose status it changed, for the caller to announce. */
export type ExecutorPairingDecision = { response: ExecutorPairingPollResponse; changedExecutorId: string | null }

/**
 * The machine's own word on a pairing. `confirm` adds nothing any more — the
 * claim activated the executor — but clients released before that may still
 * send it after a claim, so an activated claim with the matching digest
 * answers `confirmed` again, idempotently. `reject` and `cancel` close the
 * pairing: before a claim they retire the code; after one they revoke the
 * executor the claim created, as the computer's sign-off does, because from
 * the person's side both mean "this computer said no to that team".
 */
export const decideExecutorCodePairing = async (
  prisma: PrismaClient, input: ExecutorPairingDecisionRequest | ExecutorPairingPollRequest,
  action: 'confirm' | 'reject' | 'cancel', names: PairingNames, audit: PairingAudit,
  onLeasesEnded?: ExecutorPairingLeaseNotice, now = new Date(),
): Promise<ExecutorPairingDecision> => {
  assertPairingTimestamp(input.timestamp, now)
  const initial = await prisma.executorPairingCode.findUnique({
    where: { id: input.pairingId }, include: { executor: true },
  })
  const machinePublicKey = initial?.machinePublicKey ?? (action === 'cancel' ? input.machinePublicKey : undefined)
  if (!machinePublicKey) pairingUnavailable()
  const { signature, ...payload } = input
  assertPairingProof(machinePublicKey, `nessie.executor.pairing.${action}.v1`, payload, signature)
  // The claim's names are display only and resolved before the lock; the
  // person's authority was decided live when they claimed the code.
  const claim = initial?.executor && initial.claimDigest && action === 'confirm'
    ? await claimFor(initial.executor, initial.claimDigest, names) : undefined
  let ended: ExecutorLeaseRef[] = []
  const decision = await prisma.$transaction(async (tx): Promise<ExecutorPairingDecision> => {
    await lockPairing(tx, input.pairingId)
    const pairing = await tx.executorPairingCode.findUnique({
      where: { id: input.pairingId }, include: { executor: true },
    })
    if (!pairing) {
      if (action !== 'cancel') pairingUnavailable()
      const cancelled = await cancelUnrecordedPairing(tx, input, machinePublicKey, audit, now)
      ended = cancelled.ended
      return { response: cancelled.response, changedExecutorId: cancelled.changedExecutorId }
    }
    if (pairing.machinePublicKey !== machinePublicKey) pairingUnavailable()
    const executor = pairing.executor
    if (action !== 'cancel' && (
      !('executorId' in input) || input.executorId !== executor?.id || input.claimDigest !== pairing.claimDigest
    )) pairingUnavailable()
    const answer = (status: 'confirmed' | 'rejected'): ExecutorPairingPollResponse => ({
      pairingId: pairing.id, fingerprint: pairing.fingerprint, expiresAt: pairing.expiresAt.toISOString(), status,
      ...(claim && status === 'confirmed' ? { claim } : {}),
    })
    if (action === 'confirm') {
      if (!executor || !claim || !pairing.confirmedAt || pairing.rejectedAt || executor.status === 'revoked') {
        pairingUnavailable()
      }
      return { response: answer('confirmed'), changedExecutorId: null }
    }
    if (pairing.rejectedAt) return { response: answer('rejected'), changedExecutorId: null }
    let changedExecutorId: string | null = null
    if (executor && executor.status !== 'revoked') {
      // An activated executor may already have connected and hold leases;
      // their holders hear once this commits.
      ended = await revokePairingExecutor(tx, executor.id, undefined, { discardUnseen: true })
      changedExecutorId = executor.id
      await audit(tx, {
        action: 'executor.pairing.rejected', executorId: executor.id,
        organizationId: executor.organizationId, userId: executor.pairingOwnerUserId,
      })
    }
    await tx.executorPairingCode.update({ where: { id: pairing.id }, data: { rejectedAt: now } })
    return { response: answer('rejected'), changedExecutorId }
  })
  if (ended.length > 0) await onLeasesEnded?.(ended)
  return decision
}

export const readExecutorPairingConnection = async (
  prisma: PrismaClient, input: ExecutorPairingConnectionRequest, names: PairingNames, now = new Date(),
): Promise<ExecutorPairingClaim> => {
  assertPairingTimestamp(input.timestamp, now)
  const executor = await prisma.executor.findUnique({ where: { id: input.executorId } })
  if (!executor?.machinePublicKey) pairingUnavailable()
  const { signature, ...payload } = input
  assertPairingProof(executor.machinePublicKey, 'nessie.executor.pairing.connection.v1', payload, signature)
  // Authenticate first. Only this connection's key may learn that it is
  // definitively inactive; missing records and transport failures stay unknown.
  if (executor.status === 'revoked' || executor.status === 'pending_pairing') {
    throw new ExecutorError(EXECUTOR_ERROR_CODES.PAIRING_CONNECTION_INACTIVE, 'This computer connection is inactive.')
  }
  return claimFor(executor, connectionClaimDigest(executor), names)
}

/** What a removed connection's row says, so Nessie reads "Disconnected" with the reason. */
export const EXECUTOR_SIGNED_OFF_DETAIL = 'This computer removed the team.'

/**
 * The computer removed this team's connection and says so with the machine
 * key it is about to delete. The row is revoked with the same fence as a
 * replacement — sessions stop, leases and standing policies end — so Nessie
 * shows the computer as Disconnected instead of letting it age into Offline.
 * An already revoked row answers the same way: the computer is gone either way.
 */
export const signOffExecutorPairing = async (
  prisma: PrismaClient, input: ExecutorPairingConnectionRequest, audit: PairingAudit,
  onLeasesEnded?: ExecutorPairingLeaseNotice, now = new Date(),
): Promise<{ signedOff: true }> => {
  assertPairingTimestamp(input.timestamp, now)
  const executor = await prisma.executor.findUnique({ where: { id: input.executorId } })
  if (!executor?.machinePublicKey) pairingUnavailable()
  const { signature, ...payload } = input
  assertPairingProof(executor.machinePublicKey, 'nessie.executor.pairing.sign-off.v1', payload, signature)
  const ended = await prisma.$transaction(async (tx) => {
    // Decided under the executor's lock, so concurrent sign-offs revoke once.
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`executor:${executor.id}`}, 0))`)
    const current = await tx.executor.findUniqueOrThrow({ where: { id: executor.id } })
    if (current.status === 'revoked') return []
    const leases = await revokePairingExecutor(tx, executor.id, EXECUTOR_SIGNED_OFF_DETAIL)
    await audit(tx, {
      action: 'executor.pairing.signed_off', executorId: executor.id,
      organizationId: executor.organizationId, userId: executor.pairingOwnerUserId,
    })
    return leases
  })
  if (ended.length > 0) await onLeasesEnded?.(ended)
  return { signedOff: true }
}
