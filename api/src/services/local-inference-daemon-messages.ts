import crypto from 'node:crypto'

import type { Prisma, PrismaClient } from '@prisma/client'
import type { NessieConfig } from '@nessie/config'
import { EPHEMERAL_TOKEN_KIND } from '@nessie/db'
import { acknowledgeNeverAcceptedPersonalTermination } from './personal-inference-termination-disposal.js'
import type { PersonalReceiptScope } from './executor-personal-receipt-auth.js'
import { settleLocalInferenceAttemptAdmission, type HumanAuthorityAdmission } from '@nessie/runtime'
import { verifyLocalInferenceEnvelope } from '@nessie/local-inference-host'
import type {
  LocalInferenceSignedEnvelope, LocalInferenceTermination, ObservedLocalModel,
} from '@nessie/schemas'

import { followRunningLocalModels } from './local-inference-binding-reconfiguration.js'
import {
  authorizeLocalInferenceDaemon,
  executorLocalInferenceDaemonStillAuthorized,
  type LocalInferenceDaemonAuthorization,
} from './local-inference-daemon-auth.js'

const ENVELOPE_FRESHNESS_MS = 30_000

const challengeDigest = (challenge: string): string => crypto.createHash('sha256').update(challenge).digest('hex')

/** A signed header is only ever accepted within this window of the server's clock. */
export const localInferenceEnvelopeIsFresh = (envelope: { sentAt: string }, now = Date.now()): boolean => {
  const sentAt = Date.parse(envelope.sentAt)
  return Number.isFinite(sentAt) && Math.abs(now - sentAt) <= ENVELOPE_FRESHNESS_MS
}

/**
 * The host socket's handshake: a one-use challenge signed for the host's
 * current connection epoch. Unlike the connection claim it does not advance
 * the epoch, so a dropped socket that reconnects stays the same connection of
 * the same process; only a new process claims (and fences the old one).
 */
export const openLocalInferenceDaemonSocket = async (
  prisma: PrismaClient,
  input: { challenge: string; envelope: LocalInferenceSignedEnvelope },
  config?: NessieConfig, humanAuthority?: HumanAuthorityAdmission,
): Promise<LocalInferenceDaemonAuthorization | null> => {
  const authorization = await authorizeLocalInferenceDaemon(prisma, input.envelope, config ? { config,
    humanAuthority } : undefined)
  const host = authorization?.host
  if (!host || !authorization || input.envelope.purpose !== 'claim' || !localInferenceEnvelopeIsFresh(input.envelope)
    || BigInt(input.envelope.connectionEpoch) !== BigInt(host.connectionEpoch)) return null
  const verified = verifyLocalInferenceEnvelope({
    body: { challenge: input.challenge }, envelope: input.envelope, machinePublicKey: authorization.machinePublicKey,
  })
  if (!verified.ok) return null
  const opened = await prisma.$transaction(async (tx) => {
    if (!await executorLocalInferenceDaemonStillAuthorized(tx, authorization)) return false
    const consumed = await tx.ephemeralAuthToken.updateMany({
      where: {
        kind: EPHEMERAL_TOKEN_KIND.LOCAL_INFERENCE_CHALLENGE,
        lookupKey: challengeDigest(input.challenge),
        subjectId: host.id,
        consumedAt: null,
        expiresAt: { gt: new Date() },
        AND: [
          { payload: { path: ['purpose'], equals: 'daemon' } },
          { payload: { path: ['connectionEpoch'], equals: host.connectionEpoch } },
        ],
      },
      data: { consumedAt: new Date() },
    })
    if (consumed.count !== 1) return false
    const current = await tx.localInferenceHost.findFirst({
      where: { connectionEpoch: host.connectionEpoch, id: host.id, revokedAt: null }, select: { id: true },
    })
    return current !== null
  })
  return opened ? authorization : null
}

/**
 * The host's 20-second inventory report. Its sequence stays durable (one row
 * per host and purpose) because it extends the host's availability lease; an
 * old signed heartbeat can never extend it again.
 */
export const recordLocalInferenceHeartbeat = async (prisma: PrismaClient, input: {
  authorization: LocalInferenceDaemonAuthorization
  heartbeat: { inventory: ObservedLocalModel[]; paused: boolean; displayLabel?: string }
  sequence: number
  stillAuthorized?: (tx: Prisma.TransactionClient) => Promise<boolean>
}): Promise<'recorded' | 'fenced' | 'replay'> => prisma.$transaction(async (tx) => {
  const host = input.authorization.host
  if (!await executorLocalInferenceDaemonStillAuthorized(tx, input.authorization)
    || input.stillAuthorized && !await input.stillAuthorized(tx)) return 'fenced'
  await tx.$executeRaw`
    SELECT pg_advisory_xact_lock(hashtextextended(${`local-inference-host:${host.id}:heartbeat`}::text, 0))
  `
  const scopeKey = `${host.id}:heartbeat`
  const previous = await tx.systemCursor.findUnique({
    where: {
      namespace_scopeKey: {
        namespace: 'local_inference_host_sequence',
        scopeKey,
      },
    },
    select: { valueBigInt: true },
  })
  const next = BigInt(input.sequence)
  if (previous?.valueBigInt != null && previous.valueBigInt >= next) return 'replay'
  await tx.systemCursor.upsert({
    where: {
      namespace_scopeKey: {
        namespace: 'local_inference_host_sequence',
        scopeKey,
      },
    },
    create: {
      namespace: 'local_inference_host_sequence',
      scopeKey,
      groupKey: host.id,
      valueBigInt: next,
    },
    update: { valueBigInt: next },
  })
  const updated = await tx.localInferenceHost.updateMany({
    where: { connectionEpoch: host.connectionEpoch, id: host.id, revokedAt: null },
    data: {
      inventory: input.heartbeat.inventory, inventoryObservedAt: new Date(), lastSeenAt: new Date(),
      ...(host.role === 'chatgpt' && input.heartbeat.displayLabel ? { displayLabel: input.heartbeat.displayLabel } : {}),
      // A device may always pause itself, including while offline. Only the
      // custodian's resume route clears that pause; a restarted daemon saying
      // `paused: false` cannot silently reverse the owner's decision.
      ...(input.heartbeat.paused ? { pausedAt: new Date() } : {}),
    },
  })
  if (updated.count !== 1) return 'fenced'
  await followRunningLocalModels(tx, { hostId: host.id, inventory: input.heartbeat.inventory })
  return 'recorded'
})

/**
 * A sibling transport proves the same enrolled resource and may replay its
 * coordinator's durable confirmation after the original host exits.
 */
export const settleLocalInferenceTermination = async (tx: Prisma.TransactionClient, input: {
  hostId: string; termination: LocalInferenceTermination; personalReceiptScope?: PersonalReceiptScope
}): Promise<boolean> => {
  if (input.personalReceiptScope) {
    if (input.personalReceiptScope.hostId !== input.hostId
      || input.personalReceiptScope.attemptId !== input.termination.attemptId) return false
    if (input.personalReceiptScope.disposition === 'never_accepted_closed') {
      return acknowledgeNeverAcceptedPersonalTermination(tx, input.personalReceiptScope, input.termination)
    }
    return settleLocalInferenceAttemptAdmission(tx, input.termination)
  }
  if (input.termination.inferenceSource?.kind === 'chatgpt') return false
  const host = await tx.localInferenceHost.findFirst({
    where: { id: input.hostId, inferenceResourceId: input.termination.resourceId }, select: { id: true },
  })
  if (!host) return false
  return settleLocalInferenceAttemptAdmission(tx, input.termination)
}
