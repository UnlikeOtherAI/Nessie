import { randomBytes } from 'node:crypto'
import { Prisma, type PrismaClient, type ExecutorT3ExecutionIssuer } from '@prisma/client'
import { z } from 'zod'
import { captureHumanAuthorityReference, matchesCapturedHumanAuthority, verifyUoaHumanAction,
  type UoaAssuranceResolver } from '@nessie/runtime'
import { ExecutorSsoVerificationSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { T3ExecutionIssuerDescriptorSchema, T3ExecutionIssuerChallengeSchema, T3ExecutionIssuerProofPayloadSchema,
  T3ExecutionReceiptSchema, T3_EXECUTION_ISSUER_DOMAIN } from '@nessie/schemas/t3-session'
import { lockExecutorConnection } from '../../executor-daemon-proof.js'
import { lockT3HumanAuthorityRows } from './authority-locks.js'
import type { T3CredentialDb } from './credential-store.js'
import { requireT3EnvironmentHuman } from './human.js'
import { requireT3ExecutionOwner, requireT3ExecutionOwnerActor,
  requireT3ExecutionIssuer } from './native-execution-owner.js'
import { executionDigest, executionRefused, executionIssuerKeyId,
  verifyExecutionReceipt } from './native-execution-crypto.js'

export const T3ExecutionIssuerEnrollmentInputSchema = z.object({
  offerId: z.string().regex(/^[a-f0-9]{64}$/), requestId: z.string().uuid(),
}).strict()
export const T3ExecutionIssuerApproveInputSchema = z.object({
  keyId: z.string().regex(/^[a-f0-9]{64}$/), ssoVerification: ExecutorSsoVerificationSchema,
}).strict()

/** Signed daemon transport supplies executorId; a candidate remains untrusted. */
export const consumeT3ExecutionIssuerOffer = async (tx: T3CredentialDb, executorId: string, raw: unknown) => {
  const descriptor = T3ExecutionIssuerDescriptorSchema.parse(raw)
  const executor = await tx.executor.findUnique({ where: { id: executorId } })
  if (!executor || executor.status !== 'online' || descriptor.executorId !== executorId
    || executionIssuerKeyId(descriptor.publicKey) !== descriptor.keyId) return executionRefused()
  const current = await tx.executorT3ExecutionIssuerOffer.findFirst({ where: {
    executorId, keyId: descriptor.keyId, descriptor: { equals: descriptor },
    connectionEpoch: executor.activeConnectionEpoch, executorRevision: executor.authorizationRevision,
    expiresAt: { gt: new Date() },
  }, orderBy: { createdAt: 'desc' } })
  // A retry keeps its original live offer. Once that offer expires, the next
  // authenticated observation creates a new candidate rather than extending it.
  const row = current ?? await tx.executorT3ExecutionIssuerOffer.create({ data: {
    id: randomBytes(32).toString('hex'), executorId, keyId: descriptor.keyId, descriptor,
    connectionEpoch: executor.activeConnectionEpoch, executorRevision: executor.authorizationRevision,
    expiresAt: new Date(Date.now() + 300_000),
  } })
  return { offerId: row.id, status: 'pending' as const, expiresAt: row.expiresAt.toISOString() }
}

/** Human review discovery. A displayed descriptor remains an untrusted candidate. */
export const listT3ExecutionIssuerOffers = async (
  db: PrismaClient, actor: AuthorizedActionContext, executorId: string, publicOrigin: string,
) => {
  requireT3ExecutionOwnerActor(actor)
  const human = await requireT3EnvironmentHuman(db, actor, true)
  return db.$transaction(async tx => {
    await lockT3HumanAuthorityRows(tx, [human])
    await lockExecutorConnection(tx, executorId)
    const { executor } = await requireT3ExecutionOwner(tx, human, executorId)
    const rows = await tx.executorT3ExecutionIssuerOffer.findMany({ where: { executorId,
      connectionEpoch: executor.activeConnectionEpoch, executorRevision: executor.authorizationRevision,
      expiresAt: { gt: new Date() } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 64 })
    return rows.flatMap(row => {
      const descriptor = T3ExecutionIssuerDescriptorSchema.parse(row.descriptor)
      if (descriptor.executorId !== executorId || descriptor.pairedOrigin !== publicOrigin) return []
      return [{ offerId: row.id, descriptor, expiresAt: row.expiresAt.toISOString(), status: 'pending' as const }]
    })
  })
}

const review = (row: ExecutorT3ExecutionIssuer) => ({ enrollmentId: row.id, keyId: row.keyId,
  descriptor: T3ExecutionIssuerDescriptorSchema.parse(row.descriptor),
  challenge: T3ExecutionIssuerChallengeSchema.parse(row.challenge), expiresAt: row.expiresAt.toISOString(),
  status: row.revokedAt ? 'revoked' as const : row.expiresAt.getTime() <= Date.now() ? 'expired' as const
    : row.approvedAt ? 'active' as const : row.localProofDigest ? 'pending-human' as const : 'pending-local' as const,
})

export const listT3ExecutionIssuerEnrollments = async (
  db: PrismaClient, actor: AuthorizedActionContext, executorId: string,
) => {
  requireT3ExecutionOwnerActor(actor)
  const human = await requireT3EnvironmentHuman(db, actor, true)
  return db.$transaction(async tx => {
    await lockT3HumanAuthorityRows(tx, [human])
    await lockExecutorConnection(tx, executorId)
    await requireT3ExecutionOwner(tx, human, executorId)
    const rows = await tx.executorT3ExecutionIssuer.findMany({ where: { executorId,
      organizationId: human.tenant.organizationId, teamId: human.tenant.teamId!, userId: human.actor.actorId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 64 })
    return rows.map(review)
  })
}

export const createT3ExecutionIssuerEnrollment = async (
  db: PrismaClient, actor: AuthorizedActionContext, raw: unknown, publicOrigin: string,
) => {
  const input = T3ExecutionIssuerEnrollmentInputSchema.parse(raw)
  requireT3ExecutionOwnerActor(actor)
  const human = await requireT3EnvironmentHuman(db, actor, true)
  return db.$transaction(async tx => {
    await lockT3HumanAuthorityRows(tx, [human])
    const offer = await tx.executorT3ExecutionIssuerOffer.findUnique({ where: { id: input.offerId } })
    if (!offer || offer.expiresAt.getTime() <= Date.now()) return executionRefused()
    await lockExecutorConnection(tx, offer.executorId)
    const { executor } = await requireT3ExecutionOwner(tx, human, offer.executorId)
    const descriptor = T3ExecutionIssuerDescriptorSchema.parse(offer.descriptor)
    if (descriptor.pairedOrigin !== publicOrigin || offer.connectionEpoch !== executor.activeConnectionEpoch
      || offer.executorRevision !== executor.authorizationRevision) {
      return executionRefused()
    }
    const identity = { executorId: offer.executorId, teamId: human.tenant.teamId!, userId: human.actor.actorId,
      requestId: input.requestId }
    const existing = await tx.executorT3ExecutionIssuer.findUnique({
      where: { executorId_teamId_userId_requestId: identity },
    })
    if (existing) {
      if (executionDigest(existing.descriptor) !== executionDigest(descriptor)
        || !matchesCapturedHumanAuthority(existing.humanAuthority, human)) return executionRefused()
      return review(existing)
    }
    const now = Date.now(), id = randomBytes(32).toString('hex')
    const challenge = T3ExecutionIssuerChallengeSchema.parse({ version: 1, enrollmentId: id,
      executorId: executor.id, pairedOrigin: publicOrigin, descriptorDigest: executionDigest(descriptor),
      nonce: randomBytes(32).toString('hex'), issuedAtMs: now, expiresAtMs: now + 300_000 })
    const row = await tx.executorT3ExecutionIssuer.create({ data: { id, ...identity,
      organizationId: human.tenant.organizationId, humanAuthority: captureHumanAuthorityReference(human),
      keyId: descriptor.keyId, publicKey: descriptor.publicKey, descriptor, challenge,
      challengeDigest: executionDigest(challenge), executorRevision: executor.authorizationRevision,
      connectionEpoch: executor.activeConnectionEpoch, expiresAt: new Date(now + 86_400_000),
    } })
    return review(row)
  })
}

/** Only the current original owner can review or retire their execution delegation. */
const ownedEnrollment = async (tx: T3CredentialDb, actor: AuthorizedActionContext, id: string) => {
  const row = await tx.executorT3ExecutionIssuer.findUnique({ where: { id } })
  if (!row) return executionRefused()
  await lockExecutorConnection(tx, row.executorId)
  const { human } = await requireT3ExecutionOwner(tx, actor, row.executorId)
  if (row.userId !== human.actor.actorId || row.teamId !== human.tenant.teamId
    || row.organizationId !== human.tenant.organizationId) return executionRefused()
  return row
}

export const readT3ExecutionIssuerEnrollment = async (db: PrismaClient, actor: AuthorizedActionContext, id: string) =>
  db.$transaction(async tx => {
    await lockT3HumanAuthorityRows(tx, [actor])
    return review(await ownedEnrollment(tx, actor, id))
  })

/** Metadata-only machine poll; cannot activate a key or approve a local dialog. */
export const pendingT3ExecutionIssuerChallenges = async (tx: T3CredentialDb, executorId: string) => {
  const executor = await tx.executor.findUnique({ where: { id: executorId } })
  if (!executor) return executionRefused()
  const rows = await tx.executorT3ExecutionIssuer.findMany({ where: { executorId, revokedAt: null, approvedAt: null,
    localProofDigest: null, connectionEpoch: executor.activeConnectionEpoch, expiresAt: { gt: new Date() } },
  orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 64 })
  return rows.map(review).filter(row => row.challenge.expiresAtMs > Date.now())
}

export const consumeT3ExecutionIssuerProof = async (tx: T3CredentialDb, executorId: string, raw: unknown) => {
  const receipt = T3ExecutionReceiptSchema.parse(raw)
  if (Buffer.byteLength(receipt.payload, 'utf8') > 32768) return executionRefused()
  const payload = T3ExecutionIssuerProofPayloadSchema.parse(JSON.parse(receipt.payload))
  await tx.$queryRaw(Prisma.sql`SELECT id FROM executor_t3_execution_issuers
    WHERE id = ${payload.challenge.enrollmentId} FOR UPDATE`)
  const row = await tx.executorT3ExecutionIssuer.findUnique({ where: { id: payload.challenge.enrollmentId } })
  const executor = await tx.executor.findUnique({ where: { id: executorId } })
  const now = Date.now()
  if (!row || !executor || executor.status !== 'online' || executor.removedAt
    || executor.activeConnectionEpoch !== row.connectionEpoch || executor.authorizationRevision !== row.executorRevision
    || row.executorId !== executorId || row.revokedAt || row.expiresAt.getTime() <= now
    || payload.challenge.expiresAtMs <= now || payload.approvedAtMs < payload.challenge.issuedAtMs
    || payload.approvedAtMs > now + 1000 || payload.approvedAtMs > payload.challenge.expiresAtMs
    || executionDigest(payload.challenge) !== row.challengeDigest
    || executionDigest(payload.descriptor) !== executionDigest(row.descriptor)) return executionRefused()
  verifyExecutionReceipt(row.publicKey, row.keyId, T3_EXECUTION_ISSUER_DOMAIN, receipt)
  const digest = executionDigest(receipt)
  if (row.localProofDigest && row.localProofDigest !== digest) return executionRefused()
  await tx.executorT3ExecutionIssuer.updateMany({ where: { id: row.id, localProofDigest: null, revokedAt: null },
    data: { localProof: receipt, localProofDigest: digest } })
  return { enrollmentId: row.id, status: row.approvedAt ? 'active' as const : 'pending-human' as const }
}

const verificationTarget = async (db: PrismaClient, actor: AuthorizedActionContext, id: string) =>
  db.$transaction(async tx => {
    await lockT3HumanAuthorityRows(tx, [actor])
    const row = await ownedEnrollment(tx, actor, id)
    await requireT3ExecutionIssuer(tx, id, actor, false)
    if (!row.localProofDigest || !row.approvedAt
      && T3ExecutionIssuerChallengeSchema.parse(row.challenge).expiresAtMs <= Date.now()) {
      return executionRefused()
    }
    return row
  })

export const startT3ExecutionIssuerVerification = async (
  db: PrismaClient, actor: AuthorizedActionContext, id: string, resolver?: UoaAssuranceResolver,
) => {
  const row = await verificationTarget(db, actor, id)
  return verifyUoaHumanAction(db, actor, { actionDigest: row.challengeDigest,
    description: 'Approve this protected service key for native T3 execution on this computer for at most 24 hours.',
  }, resolver)
}

export const approveT3ExecutionIssuerEnrollment = async (
  db: PrismaClient, actor: AuthorizedActionContext, id: string, raw: unknown, resolver?: UoaAssuranceResolver,
) => {
  const input = T3ExecutionIssuerApproveInputSchema.parse(raw)
  const row = await verificationTarget(db, actor, id)
  if (row.keyId !== input.keyId) return executionRefused()
  if (row.approvedAt) return review(row)
  const verified = await verifyUoaHumanAction(db, actor, { actionDigest: row.challengeDigest,
    description: 'Approve this protected service key for native T3 execution on this computer for at most 24 hours.',
    verification: input.ssoVerification }, resolver)
  if (!('verified' in verified) || verified.actionDigest !== row.challengeDigest) return executionRefused()
  return db.$transaction(async tx => {
    await lockT3HumanAuthorityRows(tx, [actor])
    await ownedEnrollment(tx, actor, id)
    const current = await requireT3ExecutionIssuer(tx, id, actor, false)
    if (!current.localProofDigest || current.challengeDigest !== verified.actionDigest
      || T3ExecutionIssuerChallengeSchema.parse(current.challenge).expiresAtMs <= Date.now()) return executionRefused()
    await tx.executorT3ExecutionIssuer.updateMany({ where: { executorId: row.executorId, userId: row.userId,
      teamId: row.teamId, id: { not: id }, approvedAt: { not: null }, revokedAt: null },
    data: { revokedAt: new Date() } })
    await tx.executorT3ExecutionIssuer.updateMany({ where: { id, approvedAt: null, revokedAt: null },
      data: { approvedAt: new Date() } })
    return review(await tx.executorT3ExecutionIssuer.findUniqueOrThrow({ where: { id } }))
  })
}

export const revokeT3ExecutionIssuerEnrollment = async (db: PrismaClient, actor: AuthorizedActionContext, id: string) =>
  db.$transaction(async tx => {
    await lockT3HumanAuthorityRows(tx, [actor])
    await ownedEnrollment(tx, actor, id)
    await tx.executorT3ExecutionIssuer.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: new Date() } })
    return review(await tx.executorT3ExecutionIssuer.findUniqueOrThrow({ where: { id } }))
  })
