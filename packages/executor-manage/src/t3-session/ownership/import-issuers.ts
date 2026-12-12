import { randomBytes, randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { EPHEMERAL_TOKEN_KIND } from '@nessie/db'
import { RetainedIssuerOfferReportSchema, RetainedIssuerOfferSchema, RetainedIssuerEnrollmentInputSchema,
  RetainedIssuerEnrollmentChallengeSchema, RetainedIssuerReviewSchema, RetainedIssuerDiscoverySchema,
  RetainedIssuerPendingRequestSchema, RetainedIssuerPendingSchema,
  type AuthorizedActionContext } from '@nessie/schemas'
import { authorizeExecutorDaemonControlCall } from '../../executor-daemon.js'
import { lockExecutorConnection } from '../../executor-daemon-proof.js'
import { importDigest, importRefused, requireImportComputer, requireImportRoot } from './import-authority.js'
import { retainedIssuerKeyId } from './import-issuer-authority.js'

/** Candidate public metadata only. Discovery and transport signatures do not approve a key. */
export async function reportRetainedIssuerOffer(db: PrismaClient, raw: unknown) {
  const input = RetainedIssuerOfferReportSchema.parse(raw)
  const { signature, ...payload } = input
  return authorizeExecutorDaemonControlCall(db, { ...input, payload, signature, type: 'retained_import' }, async tx => {
    const offer = input.offer
    if (offer.executorId !== input.executorId || retainedIssuerKeyId(offer.publicKey) !== offer.keyId
      || offer.expiresAtMs <= Date.now() || offer.expiresAtMs > Date.now() + 300_000) importRefused()
    await requireImportRoot(tx, offer)
    const digest = importDigest(offer)
    const offerId = randomUUID()
    const row = await tx.ephemeralAuthToken.upsert({
      where: { kind_lookupKey: { kind: EPHEMERAL_TOKEN_KIND.EXECUTOR_T3_ISSUER_OFFER, lookupKey: digest } },
      update: {},
      create: {
        kind: EPHEMERAL_TOKEN_KIND.EXECUTOR_T3_ISSUER_OFFER,
        lookupKey: digest,
        subjectId: input.executorId,
        keyVersion: offerId,
        payload: { id: offerId, keyId: offer.keyId, offer } as unknown as Prisma.InputJsonValue,
        expiresAt: new Date(offer.expiresAtMs),
      },
    })
    const payloadObj = row.payload as { id?: string }
    return { offerId: payloadObj.id ?? row.keyVersion ?? offerId, status: 'pending' as const }
  })
}

/** Protected local Settings polls only metadata needed for explicit review.
 * A queued challenge grants no local action and no import capability.
 */
export async function pendingRetainedIssuerActions(db: PrismaClient, raw: unknown) {
  const input = RetainedIssuerPendingRequestSchema.parse(raw)
  const { signature, ...payload } = input
  return authorizeExecutorDaemonControlCall(db, { ...input, signature, payload, type: 'retained_import' }, async tx => {
    const where = { executorId: input.executorId, revokedAt: null, expiresAt: { gt: new Date() } }
    const enrollments = await tx.executorT3ImportIssuer.findMany({ where: { ...where, localProofDigest: null,
      approvedAt: null }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
    const grants = await tx.executorT3ImportGrant.findMany({ where: { ...where, consumedAt: null },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
    return RetainedIssuerPendingSchema.parse({ enrollments: enrollments.map(row => row.challenge),
      imports: grants.map(row => row.challenge) })
  })
}

export async function createRetainedIssuerEnrollment(db: PrismaClient, actor: AuthorizedActionContext, raw: unknown) {
  const input = RetainedIssuerEnrollmentInputSchema.parse(raw)
  return db.$transaction(async tx => {
    const offerRow = await tx.ephemeralAuthToken.findFirst({
      where: { kind: EPHEMERAL_TOKEN_KIND.EXECUTOR_T3_ISSUER_OFFER, keyVersion: input.offerId },
    })
    if (!offerRow || offerRow.expiresAt.getTime() <= Date.now()) importRefused()
    const offer = RetainedIssuerOfferSchema.parse((offerRow.payload as { offer?: unknown }).offer)
    await lockExecutorConnection(tx, offer.executorId)
    const { human, executor } = await requireImportComputer(tx, actor, offer.executorId)
    await requireImportRoot(tx, offer)
    const key = { executorId: offer.executorId, userId: human.userId, teamId: human.teamId, requestId: input.requestId }
    const prior = await tx.executorT3ImportIssuer.findUnique({ where: { executorId_userId_teamId_requestId: key } })
    if (prior) {
      if (prior.keyId !== offer.keyId || prior.physicalRootKey !== offer.physicalRootKey
        || prior.databaseIdentity !== offer.databaseIdentity || prior.environmentIdentity !== offer.environmentIdentity
        || prior.admittedRootKey !== offer.admittedRootKey
          || prior.environmentId !== offer.environmentId) importRefused()
      return readRetainedIssuerEnrollment(tx, actor, prior.id)
    }
    const challenge = RetainedIssuerEnrollmentChallengeSchema.parse({ ...offer, enrollmentId: randomUUID(),
      nonce: randomBytes(32).toString('base64url'), recipient: { subject: human.identity.subject,
        organizationId: human.identity.organizationId, teamId: human.identity.teamId } })
    await tx.executorT3ImportIssuer.create({ data: { id: challenge.enrollmentId, ...key,
      organizationId: human.organizationId, subject: human.identity.subject,
      externalOrgId: human.identity.organizationId, externalTeamId: human.identity.teamId,
      environmentId: offer.environmentId, physicalRootKey: offer.physicalRootKey,
        admittedRootKey: offer.admittedRootKey,
      databaseIdentity: offer.databaseIdentity, environmentIdentity: offer.environmentIdentity,
      publicKey: offer.publicKey, keyId: offer.keyId, challenge: challenge as unknown as Prisma.InputJsonObject,
      challengeDigest: importDigest(challenge), executorRevision: executor.authorizationRevision,
      expiresAt: new Date(challenge.expiresAtMs),
    } })
    return readRetainedIssuerEnrollment(tx, actor, challenge.enrollmentId)
  })
}

export async function readRetainedIssuerEnrollment(db: PrismaClient | Prisma.TransactionClient,
  actor: AuthorizedActionContext, enrollmentId: string) {
  const issuer = await db.executorT3ImportIssuer.findUnique({ where: { id: enrollmentId } })
  if (!issuer) importRefused()
  const { human } = await requireImportComputer(db, actor, issuer.executorId)
  if (issuer.userId !== human.userId || issuer.teamId !== human.teamId || issuer.organizationId !== human.organizationId
    || issuer.subject !== human.identity.subject || issuer.externalOrgId !== human.identity.organizationId
    || issuer.externalTeamId !== human.identity.teamId) importRefused()
  return RetainedIssuerReviewSchema.parse({ enrollmentId, challenge: issuer.challenge,
    status: issuer.revokedAt ? 'revoked' : issuer.expiresAt.getTime() <= Date.now() ? 'expired'
      : issuer.approvedAt ? 'active' : issuer.localProofDigest ? 'pending-human' : 'pending-local',
    delegation: 'prospective-source-issuer', historicalOwnership: 'unproven' })
}

export async function discoverRetainedImportIssuers(db: PrismaClient, actor: AuthorizedActionContext,
  executorId: string) {
  const { human } = await requireImportComputer(db, actor, executorId)
  const offers = await db.ephemeralAuthToken.findMany({
    where: { kind: EPHEMERAL_TOKEN_KIND.EXECUTOR_T3_ISSUER_OFFER, subjectId: executorId, expiresAt: { gt: new Date() } },
    orderBy: [{ createdAt: 'desc' }, { lookupKey: 'asc' }],
    take: 100,
  })
  const issuers = await db.executorT3ImportIssuer.findMany({ where: { executorId, userId: human.userId,
    organizationId: human.organizationId, teamId: human.teamId, subject: human.identity.subject },
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], take: 100 })
  return RetainedIssuerDiscoverySchema.parse({
    offers: offers.map(row => {
      const payloadObj = row.payload as { id?: string; offer?: unknown }
      return { ...RetainedIssuerOfferSchema.parse(payloadObj.offer), offerId: payloadObj.id ?? row.keyVersion ?? '' }
    }),
    enrollments: await Promise.all(issuers.map(row => readRetainedIssuerEnrollment(db, actor, row.id))),
  })
}

export async function revokeRetainedIssuerEnrollment(db: PrismaClient, actor: AuthorizedActionContext,
  enrollmentId: string) {
  return db.$transaction(async tx => {
    const review = await readRetainedIssuerEnrollment(tx, actor, enrollmentId)
    await lockExecutorConnection(tx, review.challenge.executorId)
    await readRetainedIssuerEnrollment(tx, actor, enrollmentId)
    await tx.executorT3ImportIssuer.updateMany({ where: { id: enrollmentId, revokedAt: null },
      data: { revokedAt: new Date() } })
    return readRetainedIssuerEnrollment(tx, actor, enrollmentId)
  })
}
