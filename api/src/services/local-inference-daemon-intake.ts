import type { PrismaClient } from '@prisma/client'
import type { NessieConfig } from '@nessie/config'
import type { EncryptionKeyRingInput, HumanAuthorityAdmission } from '@nessie/runtime'

import { verifyLocalInferenceEnvelope } from '@nessie/local-inference-host'

import { authorizeLocalInferenceDaemon, executorLocalInferenceDaemonStillAuthorized } from './local-inference-daemon-auth.js'

type Envelope = {
  connectionEpoch: string
  executorConnectionEpoch?: string
  hostId: string
  organizationId: string
  purpose: string
  sentAt: string
  sequence: number
}

export const authenticateLocalInferenceDaemonEnvelope = async (
  prisma: PrismaClient,
  input: { config?: NessieConfig; humanAuthority?: HumanAuthorityAdmission; encryptionKeyRing?: EncryptionKeyRingInput;
    body: unknown; envelope: Envelope;
    purpose: 'control' | 'frames' | 'poll' | 'result' | 'goodbye' | 'resource' | 'termination' },
): Promise<{
  authorization: NonNullable<Awaited<ReturnType<typeof authorizeLocalInferenceDaemon>>>
  hostId: string
  stillAuthorized: (tx: Parameters<typeof executorLocalInferenceDaemonStillAuthorized>[0]) => Promise<boolean>
} | null> => {
  const receiptPurpose = input.purpose === 'result' || input.purpose === 'termination' ? input.purpose : undefined
  const authorization = await authorizeLocalInferenceDaemon(prisma, input.envelope, input.config ? {
    config: input.config, humanAuthority: input.humanAuthority, ...(receiptPurpose
      && input.encryptionKeyRing ? { receipt: {
      purpose: receiptPurpose, body: input.body, encryptionKeyRing: input.encryptionKeyRing,
    } } : {}),
  } : undefined)
  const stillAuthorized = (tx: Parameters<typeof executorLocalInferenceDaemonStillAuthorized>[0]) =>
    executorLocalInferenceDaemonStillAuthorized(tx, authorization!, receiptPurpose)
  const host = authorization?.host
  const verified = authorization
    ? verifyLocalInferenceEnvelope({
      body: input.body,
      envelope: input.envelope,
      machinePublicKey: authorization.machinePublicKey,
    })
    : { ok: false as const }
  const sentAt = Date.parse(input.envelope.sentAt)
  if (!host || !authorization || !verified.ok || input.envelope.purpose !== input.purpose
    || !Number.isFinite(sentAt) || Math.abs(Date.now() - sentAt) > 30_000
    || BigInt(input.envelope.connectionEpoch) !== BigInt(authorization.personalAuthority?.kind === 'personal_receipt'
      ? authorization.personalAuthority.scope.hostEpoch : host.connectionEpoch)) return null
  const accepted = await prisma.$transaction(async (tx) => {
    if (!await stillAuthorized(tx)) return false
    // Original receipts use their immutable attempt digest/fence, independent of a newer host's sequence.
    if (authorization.personalAuthority?.kind === 'personal_receipt') return true
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`local-inference-host:${host.id}:${input.purpose}`}::text, 0))`
    const scopeKey = `${host.id}:${input.purpose}`
    const prior = await tx.systemCursor.findUnique({
      where: {
        namespace_scopeKey: {
          namespace: 'local_inference_host_sequence',
          scopeKey,
        },
      },
      select: { valueBigInt: true },
    })
    if (prior?.valueBigInt != null && prior.valueBigInt >= BigInt(input.envelope.sequence)) return false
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
        valueBigInt: BigInt(input.envelope.sequence),
      },
      update: { valueBigInt: BigInt(input.envelope.sequence) },
    })
    return true
  })
  return accepted
    ? {
      authorization,
      hostId: host.id,
      stillAuthorized,
    }
    : null
}
