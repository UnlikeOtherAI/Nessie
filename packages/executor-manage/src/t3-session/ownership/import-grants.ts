import { randomBytes, randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { captureHumanAuthorityReference, type HumanAuthorityAdmission } from '@nessie/runtime'
import { RetainedImportChallengeInputSchema, RetainedImportChallengeSchema, RetainedImportCommitSchema,
  RetainedImportActivationSchema, RetainedImportGrantReviewSchema, retainedImportChallengeDigestInput,
    type AuthorizedActionContext, type RetainedImportChallengeInput,
  type RetainedImportCommit } from '@nessie/schemas'
import { authorizeExecutorDaemonControlCall } from '../../executor-daemon.js'
import { lockExecutorConnection } from '../../executor-daemon-proof.js'
import { grantSelection, importDigest, importRefused, prepareImportHuman, requireImportComputer,
  requireImportRoot, sameImportRecipient } from './import-authority.js'
import { requireRetainedIssuer, verifyRetainedIssuerSignature } from './import-issuer-authority.js'
import { consumeRetainedImportLiveProof } from './import-verification.js'
import { issueRetainedImportLease } from './import-lease-issuer.js'

export async function createRetainedImportChallenge(db: PrismaClient, actor: AuthorizedActionContext,
  raw: RetainedImportChallengeInput) {
  const request = RetainedImportChallengeInputSchema.parse(raw)
  const original = await requireRetainedIssuer(db, actor, request.issuerEnrollmentId, true)
  return db.$transaction(async tx => {
    await lockExecutorConnection(tx, original.issuer.executorId)
    const { issuer, human, executor } = await requireRetainedIssuer(tx, actor, request.issuerEnrollmentId, true)
    const root = await tx.executorT3SourceRoot.findUniqueOrThrow({ where: { executorId_physicalRootKey: {
      executorId: issuer.executorId, physicalRootKey: issuer.physicalRootKey } }, select: { captureGeneration: true } })
    // A selected-thread grant can use an existing capture, but cannot certify a
    // new whole-source capture. Whole-source refresh gets a fresh product ID.
    if (request.selection.kind === 'threads' && !root.captureGeneration) importRefused()
    const input = { ...request, executorId: issuer.executorId, environmentId: issuer.environmentId,
      physicalRootKey: issuer.physicalRootKey, admittedRootKey: issuer.admittedRootKey,
      databaseIdentity: issuer.databaseIdentity, environmentIdentity: issuer.environmentIdentity,
      // This is a new product capture generation, not a claim of captured state.
      // The importer must materialize it before the catalog can mark it ready.
      captureGeneration: request.selection.kind === 'threads' ? root.captureGeneration! : randomUUID() }
    const now = new Date()
    const expiresAt = new Date(input.grantExpiresAtMs)
    if (expiresAt.getTime() <= now.getTime() || expiresAt.getTime() > Math.min(now.getTime() + 300_000,
      issuer.expiresAt.getTime())) importRefused()
    const key = { executorId: input.executorId, userId: human.userId, teamId: human.teamId, requestId: input.requestId }
    const previous = await tx.executorT3ImportGrant.findUnique({ where: { executorId_userId_teamId_requestId: key } })
    if (previous) {
      const challenge = RetainedImportChallengeSchema.parse(previous.challenge)
      const previousInput = RetainedImportChallengeInputSchema.parse(Object.fromEntries(
        Object.keys(request).map(key => [key, challenge[key as keyof typeof challenge]])))
      if (!sameImportRecipient(previous, human) || previous.revokedAt
        || importDigest(previousInput) !== importDigest(request)
        || previous.challengeExpiresAt.getTime() <= now.getTime()) importRefused()
      return challenge
    }
    const challenge = RetainedImportChallengeSchema.parse({ ...input, version: 1, issuerKeyId: issuer.keyId,
      challengeId: randomUUID(), nonce: randomBytes(32).toString('base64url'), grantGeneration: randomUUID(),
      organizationId: human.organizationId, teamId: human.teamId,
      recipient: { subject: human.identity.subject, organizationId: human.identity.organizationId,
        teamId: human.identity.teamId }, purpose: 'retained-import-read-publish',
      issuedAtMs: now.getTime(), expiresAtMs: expiresAt.getTime() })
    await tx.executorT3ImportGrant.create({ data: { id: challenge.challengeId, ...key,
      issuerEnrollmentId: issuer.id, organizationId: human.organizationId, subject: human.identity.subject,
      externalOrgId: human.identity.organizationId, externalTeamId: human.identity.teamId,
      environmentId: input.environmentId, physicalRootKey: input.physicalRootKey,
        admittedRootKey: input.admittedRootKey,
      databaseIdentity: input.databaseIdentity, environmentIdentity: input.environmentIdentity,
      captureGeneration: input.captureGeneration, generation: challenge.grantGeneration,
      executorRevision: executor.authorizationRevision, connectionEpoch: executor.activeConnectionEpoch,
      selection: input.selection as Prisma.InputJsonObject, challenge: challenge as unknown as Prisma.InputJsonObject,
      challengeDigest: importDigest(retainedImportChallengeDigestInput(challenge)),
        challengeExpiresAt: new Date(challenge.expiresAtMs), expiresAt,
      acceptedBaseline: input.acceptedBaseline, humanAuthority: captureHumanAuthorityReference(actor), createdAt: now,
    } })
    return challenge
  })
}

/** Daemon transport admission precedes saved-human preparation; enrolled native
 * signature and one-use online proof are consumed atomically with activation.
 */
export async function commitRetainedImportConsent(db: PrismaClient, admission: HumanAuthorityAdmission,
  raw: RetainedImportCommit) {
  const input = RetainedImportCommitSchema.parse(raw)
  const { signature, ...payload } = input
  const control = { ...input, signature, payload, type: 'retained_import' as const }
  const saved = await authorizeExecutorDaemonControlCall(db, control, async tx => {
    const row = await tx.executorT3ImportGrant.findUnique({ where: { id: input.challenge.challengeId } })
    if (!row || row.executorId !== input.executorId) importRefused()
    return row.humanAuthority
  })
  const actor = await prepareImportHuman(admission, saved)
  return authorizeExecutorDaemonControlCall(db, control, async tx => {
    const grant = await tx.executorT3ImportGrant.findUnique({ where: { id: input.challenge.challengeId } })
    if (!grant) importRefused()
    const { human, executor } = await requireImportComputer(tx, actor, input.executorId)
    const now = new Date()
    if (!sameImportRecipient(grant, human) || grant.executorId !== input.executorId || grant.revokedAt
      || grant.executorRevision !== executor.authorizationRevision
      || grant.connectionEpoch.toString() !== input.connectionEpoch
      || grant.expiresAt.getTime() <= now.getTime() || grant.challengeExpiresAt.getTime() <= now.getTime()
      || grant.challengeDigest !== importDigest(retainedImportChallengeDigestInput(input.challenge))
      || input.receipt.challengeId !== grant.id || input.receipt.challengeDigest !== grant.challengeDigest
      || input.receipt.expiresAtMs !== grant.challengeExpiresAt.getTime()
      || input.receipt.expiresAtMs <= now.getTime()) importRefused()
    await requireImportRoot(tx, grant)
    const { issuer } = await requireRetainedIssuer(tx, actor, grant.issuerEnrollmentId, true)
    const { nativeSignature, ...receipt } = input.receipt
    if (receipt.issuerKeyId !== issuer.keyId || input.challenge.issuerKeyId !== issuer.keyId
      || !verifyRetainedIssuerSignature(issuer.publicKey, 'nessie.t3.retained-import.approval.v1',
        { challenge: input.challenge, receipt }, nativeSignature)
      || input.liveProof.issuerInstance !== receipt.issuerInstance || input.liveProof.receiptId !== receipt.receiptId) {
      importRefused()
    }
    await consumeRetainedImportLiveProof(tx, grant, issuer, input.liveProof, 'consume')
    const receiptDigest = importDigest(input.receipt)
    if (grant.consumedAt) {
      if (grant.localReceiptDigest !== receiptDigest || grant.localConsumptionId !== input.liveProof.consumptionId) {
        importRefused()
      }
    } else {
      const claimed = await tx.executorT3ImportGrant.updateMany({ where: { id: grant.id, consumedAt: null,
        revokedAt: null, challengeExpiresAt: { gt: now } }, data: { consumedAt: now,
        sourceOwnerGeneration: receipt.issuerInstance, localApprovalId: receipt.receiptId,
        localConsumptionId: input.liveProof.consumptionId, localReceiptDigest: receiptDigest } })
      if (claimed.count !== 1) importRefused()
    }
    // Bootstrap is only for this actual native consumption and saved human. A
    // reconciliation can reissue tokens but cannot move the original deadline.
    const deadline = Math.min((grant.consumedAt ?? now).getTime() + 60_000, input.liveProof.expiresAtMs)
    const selection = grantSelection(grant)
    const bootstrapLeases = []
    for (const purpose of selection.kind === 'whole_source' ? ['capture', 'publish'] as const : ['read', 'publish'] as const) {
      bootstrapLeases.push(await issueRetainedImportLease(tx, actor, { grantId: grant.id, purpose,
        captureGeneration: grant.captureGeneration,
        threadIds: purpose === 'read' && selection.kind === 'threads' ? selection.threadIds : [], projectIds: [] }, deadline))
    }
    return RetainedImportActivationSchema.parse({ grantId: grant.id, generation: grant.generation,
      status: 'active', basis: 'prospective_import', legacyCopyProvenance: grant.acceptedBaseline, bootstrapLeases })
  })
}

export async function revokeRetainedImportGrant(db: PrismaClient, actor: AuthorizedActionContext, grantId: string) {
  return db.$transaction(async tx => {
    const previous = await tx.executorT3ImportGrant.findUnique({ where: { id: grantId } })
    if (!previous) importRefused()
    await lockExecutorConnection(tx, previous.executorId)
    const { human } = await requireImportComputer(tx, actor, previous.executorId)
    if (!sameImportRecipient(previous, human)) importRefused()
    await tx.executorT3ImportGrant.updateMany({ where: { id: grantId, revokedAt: null },
      data: { revokedAt: new Date() } })
    return { grantId, status: 'revoked' as const }
  })
}

export async function readRetainedImportGrant(db: PrismaClient, actor: AuthorizedActionContext, grantId: string) {
  const grant = await db.executorT3ImportGrant.findUnique({ where: { id: grantId } })
  if (!grant) importRefused()
  const { human } = await requireImportComputer(db, actor, grant.executorId)
  if (!sameImportRecipient(grant, human)) importRefused()
  return RetainedImportGrantReviewSchema.parse({ grantId, generation: grant.generation,
    status: grant.revokedAt ? 'revoked' : grant.expiresAt.getTime() <= Date.now() ? 'expired'
      : grant.consumedAt ? 'active' : 'pending', basis: 'prospective_import',
    legacyCopyProvenance: grant.acceptedBaseline, selection: grantSelection(grant),
    challenge: grant.challenge, expiresAtMs: grant.expiresAt.getTime() })
}

/** Called only after the enclosing daemon envelope is authenticated. Stable
 * saved references are refreshed through the actual canonical factory; a grant
 * ID or serialized actor is never itself a human admission.
 */
export async function prepareRetainedImportGrantActor(db: PrismaClient, admission: HumanAuthorityAdmission,
  input: { executorId: string; grantId: string }) {
  const row = await db.executorT3ImportGrant.findFirst({ where: { id: input.grantId, executorId: input.executorId } })
  if (!row) importRefused()
  return prepareImportHuman(admission, row.humanAuthority)
}

export async function listRetainedImportGrants(db: PrismaClient, actor: AuthorizedActionContext, executorId: string) {
  const { human } = await requireImportComputer(db, actor, executorId)
  const rows = await db.executorT3ImportGrant.findMany({ where: { executorId, userId: human.userId,
    organizationId: human.organizationId, teamId: human.teamId, subject: human.identity.subject,
    externalOrgId: human.identity.organizationId, externalTeamId: human.identity.teamId },
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], take: 100 })
  return Promise.all(rows.map(row => readRetainedImportGrant(db, actor, row.id)))
}
